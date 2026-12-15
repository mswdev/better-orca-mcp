import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { permissionsOf } from "../../test-support/oauth-storage.js";
import { inTransaction, OAUTH_SCHEMA_VERSION, openOAuthDatabase } from "./oauth-database.js";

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

    expect(database.prepare("PRAGMA user_version").get()).toEqual({ user_version: 3 });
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

  it("refuses a database written by a newer version", () => {
    const path = databasePath();
    const newer = new DatabaseSync(path);
    newer.exec(`PRAGMA user_version = ${OAUTH_SCHEMA_VERSION + 1}`);
    newer.close();

    expect(() => openOAuthDatabase(path)).toThrow(/written by a newer version/);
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
