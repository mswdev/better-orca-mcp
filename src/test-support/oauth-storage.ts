import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrateOAuthDatabase, openOAuthDatabase } from "../auth/oauth/oauth-database.js";

/** The permission bits of a file mode. */
const PERMISSION_BITS = 0o777;

/** The files SQLite may keep for one database. */
const DATABASE_FILE_SUFFIXES = ["", "-wal", "-shm"] as const;

/** A temporary directory with an OAuth database in it. */
export interface TemporaryOAuthStore {
  /** The directory, removed by {@link TemporaryOAuthStore.remove}. */
  readonly directory: string;
  /** The database file's path. */
  readonly databasePath: string;
  /** The open connection. */
  readonly database: DatabaseSync;
  /** Closes the connection if open and removes the directory. */
  remove(): void;
}

/**
 * Creates a temporary directory and opens a new OAuth database in it.
 *
 * @returns The directory, the database and a cleanup function.
 */
export function openTemporaryOAuthStore(): TemporaryOAuthStore {
  const directory = mkdtempSync(join(tmpdir(), "oauth-store-test-"));
  const databasePath = join(directory, "oauth.sqlite");
  const database = openOAuthDatabase(databasePath);
  return {
    directory,
    databasePath,
    database,
    remove: () => {
      if (database.isOpen) {
        database.close();
      }
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/**
 * Lists the database's files that exist now: the database, its write-ahead log and its
 * shared-memory file.
 *
 * @param databasePath - The database file's path.
 * @returns The existing paths.
 */
export function databaseFiles(databasePath: string): string[] {
  return DATABASE_FILE_SUFFIXES.map((suffix) => `${databasePath}${suffix}`).filter(existsSync);
}

/**
 * Searches files for values, without ever putting a value in the result.
 *
 * @param paths - Files to read.
 * @param values - Labelled values to look for.
 * @returns The labels of the values found in any of the files.
 */
export function findValuesInFiles(
  paths: readonly string[],
  values: Readonly<Record<string, string>>,
): string[] {
  const contents = paths.map((path) => readFileSync(path));
  return Object.entries(values)
    .filter(([, value]) => contents.some((content) => content.includes(value)))
    .map(([label]) => label);
}

/**
 * The permission bits of a file.
 *
 * @param path - The file.
 * @returns For example `0o600`.
 */
export function permissionsOf(path: string): number {
  return statSync(path).mode & PERMISSION_BITS;
}

/**
 * Opens an OAuth database in memory, with the current schema: for tests that write many rows and
 * need no file.
 *
 * @returns The open connection; it is gone once closed.
 */
export function openMemoryOAuthDatabase(): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  migrateOAuthDatabase(database);
  return database;
}

/**
 * Counts the used refresh tokens the store keeps.
 *
 * @param database - The open OAuth database.
 * @param grantId - Only this grant's; every grant's when absent.
 * @returns How many rows `consumed_refresh_token` holds.
 */
export function countConsumedRefreshTokens(database: DatabaseSync, grantId?: string): number {
  const row = database
    .prepare(
      "SELECT COUNT(*) AS count FROM consumed_refresh_token WHERE ?1 IS NULL OR grant_id = ?1",
    )
    .get(grantId ?? null) as { count: number };
  return row.count;
}

/** The used refresh tokens of each grant and in all. */
export interface ConsumedRefreshTokenCounts {
  /** For each grant that has any, how many. */
  readonly perGrant: Readonly<Record<string, number>>;
  /** How many in all. */
  readonly total: number;
}

/**
 * The counts the database keeps of used refresh tokens (`consumed_refresh_token_count` and
 * `consumed_refresh_token_total`), and the same counted from the rows, for tests that check the
 * kept counts never drift from the rows.
 *
 * @param database - The open OAuth database.
 * @returns The kept counts and the counted ones.
 */
export function consumedRefreshTokenCounts(database: DatabaseSync): {
  kept: ConsumedRefreshTokenCounts;
  counted: ConsumedRefreshTokenCounts;
} {
  const kept = database
    .prepare("SELECT grant_id, used FROM consumed_refresh_token_count")
    .all() as Array<{ grant_id: string; used: number }>;
  const counted = database
    .prepare("SELECT grant_id, COUNT(*) AS used FROM consumed_refresh_token GROUP BY grant_id")
    .all() as Array<{ grant_id: string; used: number }>;
  const total = database.prepare("SELECT used FROM consumed_refresh_token_total").get() as {
    used: number;
  };
  return {
    kept: { perGrant: byGrant(kept), total: total.used },
    counted: { perGrant: byGrant(counted), total: countConsumedRefreshTokens(database) },
  };
}

/** Rows of a grant and a count, as one object keyed by grant. */
function byGrant(rows: ReadonlyArray<{ grant_id: string; used: number }>): Record<string, number> {
  return Object.fromEntries(rows.map((row) => [row.grant_id, row.used]));
}

/** One grant's used refresh tokens to add directly, for tests of the bounds. */
export interface ConsumedRefreshTokenFill {
  /** The grant they belong to. */
  readonly grantId: string;
  /** How many to add, each with a random hash. */
  readonly count: number;
  /** Their expiry, in milliseconds since the epoch. */
  readonly expiresAt: number;
}

/**
 * Adds used refresh tokens to a grant directly, far faster than refreshing that many times.
 *
 * @param database - The open OAuth database.
 * @param fill - The grant, how many, and their expiry.
 */
export function addConsumedRefreshTokens(
  database: DatabaseSync,
  fill: ConsumedRefreshTokenFill,
): void {
  database
    .prepare(
      `WITH RECURSIVE counter(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM counter
         WHERE value < :count)
       INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
       SELECT randomblob(32), :grantId, :expiresAt, CAST(:expiresAt / 1000 AS INTEGER) FROM counter`,
    )
    .run({ count: fill.count, grantId: fill.grantId, expiresAt: fill.expiresAt });
}
