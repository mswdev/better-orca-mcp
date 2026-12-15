import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./oauth-database.js";

/**
 * The password check's memory: counts of wrong passwords and their locks, server-wide (one row of
 * `login_state`) and per source (`login_source`). They live in the OAuth database, so a lock
 * survives a restart and the operator's `oauth unlock`, another process, clears it at once. The
 * password check decides what the numbers mean; this module only keeps them.
 */

/** One count of wrong passwords: how many in the current window, and the lock, if any. */
export interface LoginCounter {
  /** Wrong passwords in the current window. */
  readonly failures: number;
  /** When the current window began, in milliseconds since the epoch; unset before the first. */
  readonly windowStartedAt?: number;
  /** Until when sign-in is refused, in milliseconds since the epoch, if locked. */
  readonly lockedUntil?: number;
}

/** No wrong password yet, not locked. */
export const EMPTY_LOGIN_COUNTER: LoginCounter = { failures: 0 };

/** What `oauth unlock` cleared. */
export interface ClearedLogin {
  /** The server-wide count as it was. */
  readonly server: LoginCounter;
  /** Each source's count as it was. */
  readonly sources: readonly LoginCounter[];
}

/** A counter row, as either table stores it. */
interface CounterRow {
  failures: number;
  window_started_at: number | null;
  locked_until: number | null;
}

const COUNTER_COLUMNS = "failures, window_started_at, locked_until";

/**
 * Reads the server-wide counter.
 *
 * @param database - The open OAuth database.
 * @returns The stored counter, or {@link EMPTY_LOGIN_COUNTER} when none has been written.
 */
export function readServerCounter(database: DatabaseSync): LoginCounter {
  const row = database
    .prepare(`SELECT ${COUNTER_COLUMNS} FROM login_state WHERE singleton = 1`)
    .get() as CounterRow | undefined;
  return row === undefined ? EMPTY_LOGIN_COUNTER : counterFrom(row);
}

/**
 * Replaces the server-wide counter.
 *
 * @param database - The open OAuth database.
 * @param counter - The new counter.
 */
export function writeServerCounter(database: DatabaseSync, counter: LoginCounter): void {
  database
    .prepare(
      `INSERT INTO login_state (singleton, ${COUNTER_COLUMNS}) VALUES (1, ?, ?, ?)
       ON CONFLICT (singleton) DO UPDATE SET failures = excluded.failures,
         window_started_at = excluded.window_started_at, locked_until = excluded.locked_until`,
    )
    .run(...rowValues(counter));
}

/**
 * Reads one source's counter.
 *
 * @param database - The open OAuth database.
 * @param source - The source's key.
 * @returns Its counter, or `undefined` when it has none.
 */
export function readSourceCounter(
  database: DatabaseSync,
  source: string,
): LoginCounter | undefined {
  const row = database
    .prepare(`SELECT ${COUNTER_COLUMNS} FROM login_source WHERE source = ?`)
    .get(source) as CounterRow | undefined;
  return row === undefined ? undefined : counterFrom(row);
}

/**
 * Replaces one source's counter, adding the source when it has none.
 *
 * @param database - The open OAuth database.
 * @param source - The source's key.
 * @param counter - The new counter.
 */
export function writeSourceCounter(
  database: DatabaseSync,
  source: string,
  counter: LoginCounter,
): void {
  database
    .prepare(
      `INSERT INTO login_source (source, ${COUNTER_COLUMNS}) VALUES (?, ?, ?, ?)
       ON CONFLICT (source) DO UPDATE SET failures = excluded.failures,
         window_started_at = excluded.window_started_at, locked_until = excluded.locked_until`,
    )
    .run(source, ...rowValues(counter));
}

/**
 * Forgets one source's counter.
 *
 * @param database - The open OAuth database.
 * @param source - The source's key.
 */
export function removeSourceCounter(database: DatabaseSync, source: string): void {
  database.prepare("DELETE FROM login_source WHERE source = ?").run(source);
}

/**
 * Forgets the counters that no longer matter: those whose window began at or before
 * `windowEndedBy` and that are not locked at `now`.
 *
 * @param database - The open OAuth database.
 * @param times - The latest window start that has ended, and the current time.
 */
export function removeIdleSourceCounters(
  database: DatabaseSync,
  times: { readonly windowEndedBy: number; readonly now: number },
): void {
  database
    .prepare(
      `DELETE FROM login_source WHERE COALESCE(window_started_at, 0) <= ?
         AND COALESCE(locked_until, 0) <= ?`,
    )
    .run(times.windowEndedBy, times.now);
}

/**
 * How many sources have a counter, leaving out one key (the shared one).
 *
 * @param database - The open OAuth database.
 * @param excluded - The key not to count.
 * @returns The number of other sources with a counter.
 */
export function countSourceCounters(database: DatabaseSync, excluded: string): number {
  const row = database
    .prepare("SELECT COUNT(*) AS sources FROM login_source WHERE source != ?")
    .get(excluded) as { sources: number };
  return row.sources;
}

/**
 * Clears every count and every lock, server-wide and for every source, for the operator's
 * unlock command. It runs in one write transaction, so a password check at the same moment sees
 * either the old state or the cleared one. The server reads the state from the database on every
 * attempt, so a running server sees the change at once.
 *
 * @param database - The open OAuth database.
 * @returns What it cleared.
 */
export function clearLoginState(database: DatabaseSync): ClearedLogin {
  return inTransaction(database, () => {
    const server = readServerCounter(database);
    const rows = database
      .prepare(`SELECT ${COUNTER_COLUMNS} FROM login_source`)
      .all() as unknown as CounterRow[];
    writeServerCounter(database, EMPTY_LOGIN_COUNTER);
    database.exec("DELETE FROM login_source");
    return { server, sources: rows.map(counterFrom) };
  });
}

/** A stored row as a counter, leaving out what is not set. */
function counterFrom(row: CounterRow): LoginCounter {
  return {
    failures: row.failures,
    ...(row.window_started_at === null ? {} : { windowStartedAt: row.window_started_at }),
    ...(row.locked_until === null ? {} : { lockedUntil: row.locked_until }),
  };
}

/** A counter's column values, in {@link COUNTER_COLUMNS} order. */
function rowValues(counter: LoginCounter): [number, number | null, number | null] {
  return [counter.failures, counter.windowStartedAt ?? null, counter.lockedUntil ?? null];
}
