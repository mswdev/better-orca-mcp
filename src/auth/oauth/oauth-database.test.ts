import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  consumedRefreshTokenCounts,
  countConsumedRefreshTokens,
  openMemoryOAuthDatabase,
  permissionsOf,
} from "../../test-support/oauth-storage.js";
import { revokeGrant } from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import { inTransaction, OAUTH_SCHEMA_VERSION, openOAuthDatabase } from "./oauth-database.js";
import { hashCredential } from "./stored-record.js";

const WIDE_MODE = 0o644;
const PRIVATE_MODE = 0o600;
const PERMISSIVE_UMASK = 0;

/** The tables a version 1 build created, as it created them. */
const VERSION_1_SCHEMA = `
CREATE TABLE oauth_record (
  model TEXT NOT NULL, record_key TEXT NOT NULL, grant_id TEXT, client_id TEXT,
  session_uid TEXT, payload TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER,
  consumed_at INTEGER, active_at INTEGER, PRIMARY KEY (model, record_key)
) STRICT;
CREATE TABLE login_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1), failures INTEGER NOT NULL,
  locked_until INTEGER
) STRICT;`;

/** The tables a version 3 build created, as it created them. */
const VERSION_3_SCHEMA = `
CREATE TABLE oauth_record (
  model TEXT NOT NULL, record_key TEXT NOT NULL, grant_id TEXT, client_id TEXT,
  session_uid TEXT, payload TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER,
  consumed_at INTEGER, active_at INTEGER, client_name TEXT, PRIMARY KEY (model, record_key)
) STRICT;
CREATE INDEX oauth_record_by_grant ON oauth_record (grant_id, model);
CREATE INDEX oauth_record_by_client ON oauth_record (model, client_id);
CREATE INDEX oauth_record_by_session_uid ON oauth_record (model, session_uid);
CREATE INDEX oauth_record_by_expiry ON oauth_record (expires_at);
CREATE TABLE login_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1), failures INTEGER NOT NULL,
  locked_until INTEGER, window_started_at INTEGER
) STRICT;
CREATE TABLE login_source (
  source TEXT PRIMARY KEY, failures INTEGER NOT NULL, window_started_at INTEGER,
  locked_until INTEGER
) STRICT;`;

/** What a version 4 build added to version 3, as it created it. */
const VERSION_4_ADDITIONS = `
CREATE TABLE consumed_refresh_token (
  token_key BLOB PRIMARY KEY,
  grant_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX consumed_refresh_token_by_grant ON consumed_refresh_token (grant_id);
CREATE TRIGGER consumed_refresh_tokens_go_with_their_grant AFTER DELETE ON oauth_record
WHEN old.model = 'Grant'
BEGIN
  DELETE FROM consumed_refresh_token WHERE grant_id = old.record_key;
END;`;

const START_MS = 1_800_000_000_000;
const ONE_DAY_MS = 86_400_000;
const CLIENT_ID = "https://client.example.com/oauth/client.json";

/** Writes a record into a version 3 database as that build's adapter did. */
function writeVersion3Record(database: DatabaseSync, record: Record<string, unknown>): void {
  database
    .prepare(
      `INSERT INTO oauth_record (model, record_key, grant_id, client_id, payload, created_at,
         expires_at, consumed_at)
       VALUES (:model, :key, :grantId, :clientId, :payload, :createdAt, :expiresAt, :consumedAt)`,
    )
    .run({ grantId: null, clientId: CLIENT_ID, createdAt: START_MS, consumedAt: null, ...record });
}

/**
 * What a version 3 database holds here: one grant with a used and a live refresh token, and a
 * used refresh token of a grant that is gone.
 */
function version3Records(): Array<Record<string, unknown>> {
  const expiresAt = START_MS + ONE_DAY_MS;
  const grant = { accountId: "operator", clientId: CLIENT_ID, resources: { r: "orca:observe " } };
  const payload = JSON.stringify({ grantId: "grant-a", clientId: CLIENT_ID });
  const token = { model: "RefreshToken", grantId: "grant-a", expiresAt, payload };
  return [
    { ...token, model: "Grant", key: "grant-a", grantId: null, payload: JSON.stringify(grant) },
    { ...token, key: hashCredential("used-token"), consumedAt: START_MS / 1000 },
    { ...token, key: hashCredential("live-token") },
    { ...token, key: hashCredential("orphan-token"), grantId: "gone", consumedAt: 1 },
  ];
}

/** Writes a version 3 database, with the schema and records that build wrote. */
function writeVersion3Database(path: string): void {
  const older = new DatabaseSync(path);
  older.exec(VERSION_3_SCHEMA);
  older.exec("PRAGMA user_version = 3");
  for (const record of version3Records()) {
    writeVersion3Record(older, record);
  }
  older.close();
}

/**
 * Writes a version 4 database: two grants with used refresh tokens, one used at second 0, which
 * no build wrote but version 4 allowed.
 */
function writeVersion4Database(path: string): void {
  const older = new DatabaseSync(path);
  older.exec(`${VERSION_3_SCHEMA}${VERSION_4_ADDITIONS}`);
  older.exec("PRAGMA user_version = 4");
  for (const grantId of ["grant-a", "grant-b"]) {
    writeVersion3Record(older, { model: "Grant", key: grantId, payload: "{}" });
  }
  older
    .prepare(
      `INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
       VALUES (randomblob(32), 'grant-a', ?1, 5), (randomblob(32), 'grant-a', ?1, 0),
         (randomblob(32), 'grant-b', ?1, 7)`,
    )
    .run(START_MS + ONE_DAY_MS);
  older.close();
}

/**
 * Every table, index and trigger, and the statement that made each one of the used refresh
 * tokens. The older tables are written here in a shorter form than the build writes them.
 */
function schemaOf(database: DatabaseSync): unknown[] {
  return database
    .prepare(
      `SELECT type, name, tbl_name,
         CASE WHEN name LIKE 'consumed_refresh_token%' THEN sql END AS sql
       FROM sqlite_schema ORDER BY type, name`,
    )
    .all()
    .map((row) => ({ ...row }));
}

describe("openOAuthDatabase", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
  });

  /** A database path in a fresh temporary directory, removed after the test. */
  function databasePath(): string {
    const directory = mkdtempSync(join(tmpdir(), "oauth-database-test-"));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    return join(directory, "oauth.sqlite");
  }

  /** Opens a database that is closed after the test. */
  function open(path: string): DatabaseSync {
    const database = openOAuthDatabase(path);
    cleanups.unshift(() => database.isOpen && database.close());
    return database;
  }

  it("creates the database in write-ahead-log mode with secure delete and the schema", () => {
    const database = open(databasePath());

    const journal = database.prepare("PRAGMA journal_mode").get();
    const secureDelete = database.prepare("PRAGMA secure_delete").get();
    const version = database.prepare("PRAGMA user_version").get();

    expect(journal).toEqual({ journal_mode: "wal" });
    expect(secureDelete).toEqual({ secure_delete: 1 });
    expect(version).toEqual({ user_version: OAUTH_SCHEMA_VERSION });
  });

  it("creates the database, its log and its shared memory with mode 0600 under any umask", () => {
    const path = databasePath();
    const previousUmask = process.umask(PERMISSIVE_UMASK);
    try {
      const database = open(path);
      database.prepare("INSERT INTO login_state (singleton, failures) VALUES (1, 0)").run();

      expect([path, `${path}-wal`, `${path}-shm`].map(permissionsOf)).toEqual([
        PRIVATE_MODE,
        PRIVATE_MODE,
        PRIVATE_MODE,
      ]);
    } finally {
      process.umask(previousUmask);
    }
  });

  it("tightens an existing database and an old write-ahead log to mode 0600", () => {
    const path = databasePath();
    open(path).close();
    chmodSync(path, WIDE_MODE);
    writeFileSync(`${path}-wal`, "", { mode: WIDE_MODE });
    chmodSync(`${path}-wal`, WIDE_MODE);

    open(path);

    expect(permissionsOf(path)).toBe(PRIVATE_MODE);
    expect(permissionsOf(`${path}-wal`)).toBe(PRIVATE_MODE);
  });

  it("keeps what was stored when opened again", () => {
    const path = databasePath();
    const first = open(path);
    first.prepare("INSERT INTO login_state (singleton, failures) VALUES (1, 3)").run();
    first.close();

    const second = open(path);

    expect(second.prepare("SELECT failures FROM login_state").get()).toEqual({ failures: 3 });
  });

  it("upgrades a version 1 database, keeping its records", () => {
    const path = databasePath();
    const older = new DatabaseSync(path);
    older.exec(VERSION_1_SCHEMA);
    older.exec("PRAGMA user_version = 1");
    older.exec(
      "INSERT INTO oauth_record (model, record_key, payload, created_at) VALUES ('Grant', 'g1', '{}', 1)",
    );
    older.close();

    const database = open(path);

    expect(database.prepare("PRAGMA user_version").get()).toEqual({
      user_version: OAUTH_SCHEMA_VERSION,
    });
    expect(database.prepare("SELECT record_key, client_name FROM oauth_record").all()).toEqual([
      { record_key: "g1", client_name: null },
    ]);
  });

  it("upgrades a version 2 database to the per-source sign-in counts, keeping the lock", () => {
    const path = databasePath();
    const older = new DatabaseSync(path);
    older.exec(VERSION_1_SCHEMA);
    older.exec("ALTER TABLE oauth_record ADD COLUMN client_name TEXT");
    older.exec("PRAGMA user_version = 2");
    older.exec("INSERT INTO login_state (singleton, failures, locked_until) VALUES (1, 2, 99)");
    older.close();

    const database = open(path);

    expect(database.prepare("PRAGMA user_version").get()).toEqual({
      user_version: OAUTH_SCHEMA_VERSION,
    });
    expect(database.prepare("SELECT * FROM login_state").get()).toEqual({
      singleton: 1,
      failures: 2,
      locked_until: 99,
      window_started_at: null,
    });
    expect(database.prepare("SELECT COUNT(*) AS rows FROM login_source").get()).toEqual({
      rows: 0,
    });
  });

  it("upgrades a version 1 database through every step", () => {
    const path = databasePath();
    const older = new DatabaseSync(path);
    older.exec(VERSION_1_SCHEMA);
    older.exec("PRAGMA user_version = 1");
    older.close();

    const database = open(path);

    database.exec(
      "INSERT INTO login_source (source, failures, window_started_at) VALUES ('192.0.2.1', 1, 5)",
    );
    database.exec(
      "INSERT INTO login_state (singleton, failures, window_started_at) VALUES (1, 1, 5)",
    );
    expect(database.prepare("SELECT client_name FROM oauth_record").all()).toEqual([]);
  });

  it("upgrades a version 3 database, keeping its used refresh tokens so they still revoke", async () => {
    const path = databasePath();
    writeVersion3Database(path);

    const database = open(path);
    const tokens = createModelAdapterFactory({ database, now: () => START_MS })("RefreshToken");
    const used = await tokens.find("used-token");
    const live = await tokens.find("live-token");
    const orphan = await tokens.find("orphan-token");

    expect(database.prepare("PRAGMA user_version").get()).toEqual({
      user_version: OAUTH_SCHEMA_VERSION,
    });
    expect(used).toMatchObject({
      grantId: "grant-a",
      clientId: CLIENT_ID,
      consumed: START_MS / 1000,
    });
    expect(live).toMatchObject({ grantId: "grant-a" });
    expect(live?.consumed).toBeUndefined();
    expect(orphan).toBeUndefined();
    expect(countConsumedRefreshTokens(database)).toBe(1);
  });

  it("works on as before after the upgrade: a refresh moves its token, revocation removes it", async () => {
    const path = databasePath();
    writeVersion3Database(path);
    const database = open(path);
    const tokens = createModelAdapterFactory({ database, now: () => START_MS })("RefreshToken");

    await tokens.consume("live-token");
    const afterRefresh = countConsumedRefreshTokens(database, "grant-a");
    revokeGrant(database, "grant-a", START_MS);

    expect(afterRefresh).toBe(2);
    expect(countConsumedRefreshTokens(database)).toBe(0);
    expect(await tokens.find("live-token")).toBeUndefined();
  });

  it("upgrades a version 4 database to kept counts, with the schema a new database has", () => {
    const path = databasePath();
    writeVersion4Database(path);

    const database = open(path);
    const fresh = openMemoryOAuthDatabase();
    cleanups.push(() => fresh.close());

    expect(schemaOf(database)).toEqual(schemaOf(fresh));
    expect(consumedRefreshTokenCounts(database).kept).toEqual({
      perGrant: { "grant-a": 2, "grant-b": 1 },
      total: 3,
    });
    expect(
      database.prepare("SELECT consumed_at FROM consumed_refresh_token ORDER BY 1").all(),
    ).toEqual([{ consumed_at: 1 }, { consumed_at: 5 }, { consumed_at: 7 }]);
  });

  it("upgrades a version 3 database through version 4, to the schema a new database has", () => {
    const path = databasePath();
    writeVersion3Database(path);

    const database = open(path);
    const fresh = openMemoryOAuthDatabase();
    cleanups.push(() => fresh.close());

    expect(schemaOf(database)).toEqual(schemaOf(fresh));
    expect(consumedRefreshTokenCounts(database).kept).toEqual({
      perGrant: { "grant-a": 1 },
      total: 1,
    });
  });

  it("keeps its used refresh tokens' counts after the upgrade as rows come and go", () => {
    const path = databasePath();
    writeVersion4Database(path);
    const database = open(path);

    revokeGrant(database, "grant-a", START_MS);
    const { kept, counted } = consumedRefreshTokenCounts(database);

    expect(kept).toEqual(counted);
    expect(kept).toEqual({ perGrant: { "grant-b": 1 }, total: 1 });
  });

  /** An upgraded version 4 database at a new path. */
  function upgradedVersion4(path: string): DatabaseSync {
    writeVersion4Database(path);
    return openOAuthDatabase(path);
  }

  it.each([
    ["a new database", () => openMemoryOAuthDatabase()],
    ["an upgraded one", upgradedVersion4],
  ])("refuses a used refresh token used at second 0, and any change to one, in %s", (_l, make) => {
    const database = make(databasePath());
    cleanups.unshift(() => database.isOpen && database.close());
    const insert = database.prepare(
      `INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
       VALUES (randomblob(32), 'grant-a', 1, ?)`,
    );

    expect(() => insert.run(0)).toThrow(/CHECK constraint failed: consumed_at > 0/);
    insert.run(1);
    expect(() => database.exec("UPDATE consumed_refresh_token SET grant_id = 'other'")).toThrow(
      /a used refresh token is never changed/,
    );
  });

  it("refuses a database written by a newer version", () => {
    const path = databasePath();
    const newer = new DatabaseSync(path);
    newer.exec(`PRAGMA user_version = ${OAUTH_SCHEMA_VERSION + 1}`);
    newer.close();

    expect(() => openOAuthDatabase(path)).toThrow(/written by a newer version/);
  });
});

/** This directory: the OAuth store's code. */
const OAUTH_SOURCE_ROOT = dirname(fileURLToPath(import.meta.url));

/** Test support that writes the store's tables too. */
const OAUTH_TEST_SUPPORT = join(OAUTH_SOURCE_ROOT, "../../test-support/oauth-storage.ts");

/** A REPLACE conflict resolution, as a statement writes it: `INSERT OR REPLACE`, `REPLACE INTO`, ... */
const REPLACE_STATEMENT = /\b(OR\s+REPLACE|REPLACE\s+INTO|ON\s+CONFLICT\s+REPLACE)\b/i;

/** The store's code that is not a test, and the test support that writes its tables. */
function oauthStoreSources(): string[] {
  const sources = readdirSync(OAUTH_SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts") && !path.endsWith(".test.ts"))
    .map((path) => join(OAUTH_SOURCE_ROOT, path));
  return [...sources, OAUTH_TEST_SUPPORT];
}

/** True when code holds a REPLACE statement outside its comments. */
function usesReplace(code: string): boolean {
  const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  return REPLACE_STATEMENT.test(withoutComments);
}

describe("the store's statements", () => {
  // A REPLACE's removal of the row it replaces fires no delete trigger while
  // `recursive_triggers` is off, so the kept counts of used refresh tokens would end one high.
  it("never resolve a conflict by REPLACE, which the triggers that keep the counts would miss", () => {
    const sources = oauthStoreSources();

    const offending = sources.filter((path) => usesReplace(readFileSync(path, "utf8")));

    expect(sources).toContain(join(OAUTH_SOURCE_ROOT, "model-adapter.ts"));
    expect(offending).toEqual([]);
  });

  it("finds a REPLACE statement, and not one named in a comment", () => {
    expect(
      usesReplace('db.exec("INSERT OR REPLACE INTO consumed_refresh_token VALUES (1)");'),
    ).toBe(true);
    expect(usesReplace("db.exec(`REPLACE INTO consumed_refresh_token VALUES (1)`);")).toBe(true);
    expect(usesReplace("/** A REPLACE INTO here is refused. */\n// or INSERT OR REPLACE\n")).toBe(
      false,
    );
  });
});

describe("inTransaction", () => {
  /** An in-memory database with one table. */
  function memoryDatabase(): DatabaseSync {
    const database = new DatabaseSync(":memory:");
    database.exec("CREATE TABLE item (value INTEGER)");
    return database;
  }

  it("commits the work and returns its result", () => {
    const database = memoryDatabase();

    const result = inTransaction(database, () => {
      database.prepare("INSERT INTO item VALUES (1)").run();
      return "done";
    });

    expect(result).toBe("done");
    expect(database.prepare("SELECT COUNT(*) AS count FROM item").get()).toEqual({ count: 1 });
  });

  it("rolls the work back and rethrows when it fails", () => {
    const database = memoryDatabase();

    const failing = () =>
      inTransaction(database, () => {
        database.prepare("INSERT INTO item VALUES (1)").run();
        throw new Error("refused");
      });

    expect(failing).toThrow("refused");
    expect(database.prepare("SELECT COUNT(*) AS count FROM item").get()).toEqual({ count: 0 });
  });
});
