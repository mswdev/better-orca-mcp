import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./oauth-database.js";

/**
 * The password check's memory: how many wrong passwords in a row, and until when logins are
 * locked. It is one row of the OAuth database, so a lockout survives a restart. The password
 * check decides what the numbers mean; this module only keeps them.
 */

/** Wrong passwords since the last correct one, and the lockout, if any. */
export interface LoginState {
  /** Wrong passwords in a row. */
  readonly failures: number;
  /** Until when every login is refused, in milliseconds since the epoch, if locked. */
  readonly lockedUntil?: number;
}

/** No wrong password yet, not locked. */
export const INITIAL_LOGIN_STATE: LoginState = { failures: 0 };

/** The login state row. */
interface LoginStateRow {
  failures: number;
  locked_until: number | null;
}

/**
 * Reads the login state.
 *
 * @param database - The open OAuth database.
 * @returns The stored state, or {@link INITIAL_LOGIN_STATE} when none has been written.
 */
export function readLoginState(database: DatabaseSync): LoginState {
  const row = database
    .prepare("SELECT failures, locked_until FROM login_state WHERE singleton = 1")
    .get() as LoginStateRow | undefined;
  if (row === undefined) {
    return INITIAL_LOGIN_STATE;
  }
  return row.locked_until === null
    ? { failures: row.failures }
    : { failures: row.failures, lockedUntil: row.locked_until };
}

/**
 * Replaces the login state.
 *
 * @param database - The open OAuth database.
 * @param state - The new state.
 */
export function writeLoginState(database: DatabaseSync, state: LoginState): void {
  database
    .prepare(
      `INSERT INTO login_state (singleton, failures, locked_until) VALUES (1, ?, ?)
       ON CONFLICT (singleton) DO UPDATE SET failures = excluded.failures,
         locked_until = excluded.locked_until`,
    )
    .run(state.failures, state.lockedUntil ?? null);
}

/**
 * Clears the failure count and the lockout, for the operator's unlock command. It runs in one
 * write transaction, so a password check at the same moment sees either the old state or the
 * cleared one. The server reads the state from the database on every attempt, so a running
 * server sees the change at once.
 *
 * @param database - The open OAuth database.
 * @returns The state it replaced.
 */
export function clearLoginState(database: DatabaseSync): LoginState {
  return inTransaction(database, () => {
    const previous = readLoginState(database);
    writeLoginState(database, INITIAL_LOGIN_STATE);
    return previous;
  });
}
