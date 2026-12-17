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
export const OAUTH_SCHEMA_VERSION = 4;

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
 * The used refresh tokens (version 4). Removing a grant's row removes its used tokens with it,
 * however the grant goes: the operator's revocation, the library's, or the sweep of expired and
 * unused grants. Otherwise only the adapter removes one: a used token the library destroys, and
 * the tokens of expired grants when the table is full (see `model-adapter.ts`).
 */
const CONSUMED_REFRESH_TOKEN_TABLE = `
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
`;

/**
 * What each version adds to the one before, in order from version 1: version 2 the grant's
 * client name, version 3 the window of the server-wide count and the per-source counts, version
 * 4 the used refresh tokens. A database is upgraded one step at a time, so `UPGRADES[n - 1]`
 * upgrades version `n`.
 */
const UPGRADES: readonly string[] = [
  "ALTER TABLE oauth_record ADD COLUMN client_name TEXT;",
  `ALTER TABLE login_state ADD COLUMN window_started_at INTEGER;${LOGIN_SOURCE_TABLE}`,
  `${CONSUMED_REFRESH_TOKEN_TABLE}${MOVE_CONSUMED_REFRESH_TOKENS}`,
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
