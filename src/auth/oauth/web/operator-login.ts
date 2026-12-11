import { createHash, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  INITIAL_LOGIN_STATE,
  type LoginState,
  readLoginState,
  writeLoginState,
} from "../login-state.js";
import { inTransaction } from "../oauth-database.js";

/**
 * The operator password check of the login page. There is one operator and one counter: a
 * per-address counter means nothing behind a proxy that does not pass the client's address.
 * Wrong passwords in a row lock every login, the right password included, for a while; the
 * count and the lockout are kept in the OAuth database, so a restart does not reset them.
 */

/** Wrong passwords in a row that lock the login. */
export const MAX_FAILED_LOGINS = 5;

const MILLISECONDS_PER_MINUTE = 60_000;
const LOCKOUT_MINUTES = 15;

/** How long a lockout lasts. */
export const LOGIN_LOCKOUT_MS = LOCKOUT_MINUTES * MILLISECONDS_PER_MINUTE;

/** What a login attempt came to. */
export type LoginOutcome =
  | { readonly kind: "accepted" }
  | { readonly kind: "refused"; readonly attemptsLeft: number }
  | { readonly kind: "locked"; readonly lockedUntil: number };

/** What the check needs. */
export interface OperatorLoginOptions {
  /** The open OAuth database. */
  readonly database: DatabaseSync;
  /** The operator password (`MCP_OAUTH_OPERATOR_PASSWORD`); only its digest is kept. */
  readonly password: string;
  /** The clock, in milliseconds since the epoch. */
  readonly now?: () => number;
}

/** Checks the operator password with a persistent failure count and lockout. */
export class OperatorLogin {
  private readonly database: DatabaseSync;
  private readonly expectedDigest: Buffer;
  private readonly now: () => number;

  /**
   * @param options - Database, password and clock.
   */
  constructor(options: OperatorLoginOptions) {
    this.database = options.database;
    this.expectedDigest = digest(options.password);
    this.now = options.now ?? Date.now;
  }

  /**
   * Checks one attempt, in constant time, and records the outcome.
   *
   * @param presented - What was typed; never stored, logged or shown.
   * @returns `accepted`; `refused` with the attempts left; or `locked` with its end, also for
   *   the attempt that reached the limit and for any attempt, right or wrong, while locked.
   */
  check(presented: string): LoginOutcome {
    return inTransaction(this.database, () => {
      const now = this.now();
      const state = readLoginState(this.database);
      if (state.lockedUntil !== undefined && state.lockedUntil > now) {
        return { kind: "locked", lockedUntil: state.lockedUntil };
      }
      if (timingSafeEqual(digest(presented), this.expectedDigest)) {
        writeLoginState(this.database, INITIAL_LOGIN_STATE);
        return { kind: "accepted" };
      }
      return this.recordFailure(state, now);
    });
  }

  /**
   * The end of the current lockout, so the page can say so before anything is typed.
   *
   * @returns When the lockout ends, or `undefined` when logins are open.
   */
  lockedUntil(): number | undefined {
    const { lockedUntil } = readLoginState(this.database);
    return lockedUntil !== undefined && lockedUntil > this.now() ? lockedUntil : undefined;
  }

  /** Counts a wrong password, locking at the limit. */
  private recordFailure(state: LoginState, now: number): LoginOutcome {
    const failures = state.failures + 1;
    if (failures < MAX_FAILED_LOGINS) {
      writeLoginState(this.database, { failures });
      return { kind: "refused", attemptsLeft: MAX_FAILED_LOGINS - failures };
    }
    const lockedUntil = now + LOGIN_LOCKOUT_MS;
    writeLoginState(this.database, { failures: 0, lockedUntil });
    return { kind: "locked", lockedUntil };
  }
}

/** The fixed-length digest compared in constant time. */
function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}
