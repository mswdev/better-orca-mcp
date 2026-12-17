import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { DATA_FILE_MODE } from "../../config/data-layout.js";

/**
 * The OAuth database: one `node:sqlite` file (no native addon) under `<data>/oauth/`, mode 0600,
 * in write-ahead-log mode so the operator's `grants` commands can read and revoke while the
 * server runs. Every connection, the server's and the commands', is opened here, because the
 * connection settings below apply per connection.
 */

/** The schema version this build writes, kept in SQLite's `user_version`. */
export const OAUTH_SCHEMA_VERSION = 5;

/** How long a write waits for another process's write to finish before failing. */
const BUSY_TIMEOUT_MS = 5000;

/** The files SQLite keeps beside the database in write-ahead-log mode. */
const COMPANION_FILE_SUFFIXES = ["-wal", "-shm"] as const;

/**
 * - `oauth_record`: every oidc-provider model, one row per record (see `model-adapter.ts`).
 *   `record_key` is the record's id, or its SHA-256 for a model whose id is a credential.
 *   Times are milliseconds since the epoch, except `consumed_at`, which is the provider's own
 *   `consumed` value in seconds. `active_at` is set only on registered clients: the last time
 *   one was seen holding a grant (see `record-sweep.ts`).
 * - `login_state`: the one row of the server-wide count of wrong passwords, its window and its
 *   lock, so a lock survives a restart.
 * - `login_source`: the same for each source a wrong password came from (an IPv4 address or an
 *   IPv6 /64), bounded by the password check.
 * - `consumed_refresh_token`: the refresh tokens each grant has used up, kept so that presenting
 *   one again revokes its grant (see `model-adapter.ts`): the token's SHA-256 (32 bytes), its
 *   grant, its expiry in milliseconds and when it was used, in seconds like `consumed_at`.
 * - `consumed_refresh_token_count` and `consumed_refresh_token_total`: how many used refresh
 *   tokens each grant has, and how many there are in all, kept by triggers as rows come and go.
 */
/** The per-source counts of wrong passwords (version 3). */
const LOGIN_SOURCE_TABLE = `
CREATE TABLE login_source (
  source TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  window_started_at INTEGER,
  locked_until INTEGER
) STRICT;`;

/**
 * The used refresh tokens as version 4 created them, with the trigger that removes a grant's
 * used tokens with its row. Kept as that version wrote it: a version 3 database is upgraded
 * through it, and version 5 replaces the table.
 */
const VERSION_4_CONSUMED_REFRESH_TOKEN_TABLE = `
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

/**
 * The used refresh tokens (version 5). A used token's `consumed_at` is never 0, which the
 * library would read as "not used" and let the token refresh again.
 */
const CONSUMED_REFRESH_TOKEN_TABLE = `
CREATE TABLE consumed_refresh_token (
  token_key BLOB PRIMARY KEY,
  grant_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER NOT NULL CHECK (consumed_at > 0)
) STRICT, WITHOUT ROWID;
CREATE INDEX consumed_refresh_token_by_grant ON consumed_refresh_token (grant_id);`;

/**
 * How many used refresh tokens each grant has, and how many in all (version 5), so that a
 * refresh reads two rows to check the bounds instead of counting a grant's used tokens and the
 * whole table. Triggers keep both as rows are added and removed: by the adapter's statements,
 * the grant trigger's, a migration's or an operator command's. A row is never changed, so a
 * count can never follow it to another grant.
 *
 * One kind of statement would get past them: a REPLACE conflict resolution on the used-token
 * table. Its removal of the row it replaces fires no delete trigger unless `recursive_triggers`
 * is on, which this store leaves off, so the counts would end one high. No statement of the
 * store uses one; a test in `oauth-database.test.ts` reads the store's code to keep it so.
 */
const CONSUMED_REFRESH_TOKEN_COUNTS = `
CREATE TABLE consumed_refresh_token_count (
  grant_id TEXT PRIMARY KEY,
  used INTEGER NOT NULL CHECK (used > 0)
) STRICT, WITHOUT ROWID;
CREATE TABLE consumed_refresh_token_total (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  used INTEGER NOT NULL CHECK (used >= 0)
) STRICT;
INSERT INTO consumed_refresh_token_total (singleton, used) VALUES (1, 0);
CREATE TRIGGER consumed_refresh_token_counted_in AFTER INSERT ON consumed_refresh_token
BEGIN
  INSERT INTO consumed_refresh_token_count (grant_id, used) VALUES (new.grant_id, 1)
    ON CONFLICT (grant_id) DO UPDATE SET used = used + 1;
  UPDATE consumed_refresh_token_total SET used = used + 1 WHERE singleton = 1;
END;
CREATE TRIGGER consumed_refresh_token_counted_out AFTER DELETE ON consumed_refresh_token
BEGIN
  DELETE FROM consumed_refresh_token_count WHERE grant_id = old.grant_id AND used = 1;
  UPDATE consumed_refresh_token_count SET used = used - 1 WHERE grant_id = old.grant_id;
  UPDATE consumed_refresh_token_total SET used = used - 1 WHERE singleton = 1;
END;
CREATE TRIGGER consumed_refresh_token_never_changes BEFORE UPDATE ON consumed_refresh_token
BEGIN
  SELECT RAISE(ABORT, 'a used refresh token is never changed');
END;`;

/**
 * Removing a grant's row removes its used tokens with it, however the grant goes: the operator's
 * revocation, the library's, a refresh token used twice at once, or the sweep of expired and
 * unused grants. Otherwise only the adapter removes one, a used token the library destroys (see
 * `model-adapter.ts`).
 */
const CONSUMED_REFRESH_TOKENS_GO_WITH_THEIR_GRANT = `
CREATE TRIGGER consumed_refresh_tokens_go_with_their_grant AFTER DELETE ON oauth_record
WHEN old.model = 'Grant'
BEGIN
  DELETE FROM consumed_refresh_token WHERE grant_id = old.record_key;
END;`;

/**
 * Version 4 to 5: the table again with its check, and the counts. SQLite cannot add a check to a
 * table, so the rows move to a new one; the grant trigger is dropped first and made again last,
 * because it names the table. The counts are filled by their own triggers as the rows move. A
 * `consumed_at` of 0, which no build has written, becomes 1, so such a token still revokes.
 */
const VERSION_5_UPGRADE = `
DROP TRIGGER consumed_refresh_tokens_go_with_their_grant;
DROP INDEX consumed_refresh_token_by_grant;
ALTER TABLE consumed_refresh_token RENAME TO consumed_refresh_token_version_4;
${CONSUMED_REFRESH_TOKEN_TABLE}
${CONSUMED_REFRESH_TOKEN_COUNTS}
INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
  SELECT token_key, grant_id, expires_at, MAX(consumed_at, 1) FROM consumed_refresh_token_version_4;
DROP TABLE consumed_refresh_token_version_4;
${CONSUMED_REFRESH_TOKENS_GO_WITH_THEIR_GRANT}`;

/**
 * Moves the used refresh tokens an older build kept in `oauth_record` (at most 50 a grant) into
 * `consumed_refresh_token`, so they still revoke their grant. One whose grant is gone has
 * nothing left to revoke and is only removed.
 */
const MOVE_CONSUMED_REFRESH_TOKENS = `
INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
  SELECT unhex(token.record_key), token.grant_id, token.expires_at, token.consumed_at
  FROM oauth_record AS token
  WHERE token.model = 'RefreshToken' AND token.consumed_at IS NOT NULL
    AND token.expires_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM oauth_record AS grant_record
      WHERE grant_record.model = 'Grant' AND grant_record.record_key = token.grant_id);
DELETE FROM oauth_record
  WHERE model = 'RefreshToken' AND consumed_at IS NOT NULL AND expires_at IS NOT NULL;`;

const SCHEMA = `
CREATE TABLE oauth_record (
  model TEXT NOT NULL,
  record_key TEXT NOT NULL,
  grant_id TEXT,
  client_id TEXT,
  session_uid TEXT,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  consumed_at INTEGER,
  active_at INTEGER,
  client_name TEXT,
  PRIMARY KEY (model, record_key)
) STRICT;
CREATE INDEX oauth_record_by_grant ON oauth_record (grant_id, model);
CREATE INDEX oauth_record_by_client ON oauth_record (model, client_id);
CREATE INDEX oauth_record_by_session_uid ON oauth_record (model, session_uid);
CREATE INDEX oauth_record_by_expiry ON oauth_record (expires_at);
CREATE TABLE login_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  failures INTEGER NOT NULL,
  locked_until INTEGER,
  window_started_at INTEGER
) STRICT;
${LOGIN_SOURCE_TABLE}
${CONSUMED_REFRESH_TOKEN_TABLE}
${CONSUMED_REFRESH_TOKEN_COUNTS}
${CONSUMED_REFRESH_TOKENS_GO_WITH_THEIR_GRANT}
`;

/**
 * What each version adds to the one before, in order from version 1: version 2 the grant's
 * client name, version 3 the window of the server-wide count and the per-source counts, version
 * 4 the used refresh tokens, version 5 their counts and the check on when one was used. A
 * database is upgraded one step at a time, so `UPGRADES[n - 1]` upgrades version `n`.
 */
const UPGRADES: readonly string[] = [
  "ALTER TABLE oauth_record ADD COLUMN client_name TEXT;",
  `ALTER TABLE login_state ADD COLUMN window_started_at INTEGER;${LOGIN_SOURCE_TABLE}`,
  `${VERSION_4_CONSUMED_REFRESH_TOKEN_TABLE}${MOVE_CONSUMED_REFRESH_TOKENS}`,
  VERSION_5_UPGRADE,
];

/**
 * Opens (creating it when missing) the OAuth database. The directory must exist
 * (`ensureDataLayout` creates it with mode 0700).
 *
 * The file is created with mode 0600 before SQLite opens it, and tightened to 0600 if it is
 * wider; SQLite gives its write-ahead log and shared-memory files the database file's mode.
 * `secure_delete` overwrites deleted rows, which hold no credential anyway (see
 * `stored-record.ts`), so nothing removed lingers in free pages.
 *
 * @param path - Absolute path of the database file (`DataLayout.oauthDatabase`).
 * @returns The open connection; close it when done.
 * @throws Error when the file cannot be created or opened, or holds a newer schema.
 */
export function openOAuthDatabase(path: string): DatabaseSync {
  createPrivateFile(path);
  tightenCompanionFiles(path);
  const database = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
  try {
    database.exec("PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;");
    migrateOAuthDatabase(database);
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
}

/**
 * Runs work in one write transaction, taking the write lock first so that a check and the write
 * it guards cannot interleave with another process's write.
 *
 * @param database - An open connection.
 * @param work - Synchronous statements to run.
 * @returns What `work` returned, once committed.
 * @throws Whatever `work` threw, after rolling back.
 */
export function inTransaction<Result>(database: DatabaseSync, work: () => Result): Result {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** Creates the file with mode 0600 if missing, and sets 0600 whatever the umask or old mode. */
function createPrivateFile(path: string): void {
  closeSync(openSync(path, "a", DATA_FILE_MODE));
  chmodSync(path, DATA_FILE_MODE);
}

/**
 * A write-ahead log or shared-memory file left by an older run keeps its own mode, so it is set
 * to 0600 before SQLite opens it. Missing ones are created by SQLite with the database's mode.
 */
function tightenCompanionFiles(path: string): void {
  for (const suffix of COMPANION_FILE_SUFFIXES) {
    const companion = `${path}${suffix}`;
    if (existsSync(companion)) {
      chmodSync(companion, DATA_FILE_MODE);
    }
  }
}

/**
 * Creates the schema in a new database and upgrades one written by an older build.
 * {@link openOAuthDatabase} runs it on every connection it opens; tests also run it on an
 * in-memory connection, which has no file to protect.
 *
 * @param database - An open connection.
 * @throws Error when the database was written by a newer build.
 */
export function migrateOAuthDatabase(database: DatabaseSync): void {
  // The version is read inside the write transaction: two processes opening a new database at
  // once (the server and an operator command) then create the schema exactly once.
  inTransaction(database, () => {
    const row = database.prepare("PRAGMA user_version").get() as { user_version: number };
    if (row.user_version > OAUTH_SCHEMA_VERSION) {
      throw new Error("The OAuth database was written by a newer version of better-orca-mcp");
    }
    if (row.user_version < OAUTH_SCHEMA_VERSION) {
      const steps = row.user_version === 0 ? [SCHEMA] : UPGRADES.slice(row.user_version - 1);
      database.exec(steps.join("\n"));
      database.exec(`PRAGMA user_version = ${OAUTH_SCHEMA_VERSION}`);
    }
  });
}
