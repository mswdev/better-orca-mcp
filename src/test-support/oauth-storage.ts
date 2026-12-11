import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { openOAuthDatabase } from "../auth/oauth/oauth-database.js";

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
