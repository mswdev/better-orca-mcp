import { createHash, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  countSourceCounters,
  EMPTY_LOGIN_COUNTER,
  type LoginCounter,
  readServerCounter,
  readSourceCounter,
  removeIdleSourceCounters,
  removeSourceCounter,
  writeServerCounter,
  writeSourceCounter,
} from "../login-state.js";
import { inTransaction } from "../oauth-database.js";
import { MAX_INTERACTIONS } from "../storage-limits.js";

/**
 * The operator password check of the sign-in page. A wrong password counts three times: in its
 * sign-in, for its source (an IPv4 address or an IPv6 /64, see `ClientSourceResolver`) and
 * server-wide.
 *
 * - **A sign-in** accepts {@link MAX_PASSWORDS_PER_SIGN_IN} wrong passwords; the last ends it.
 * - **A source** is locked for {@link SOURCE_LOCKOUT_MS} after {@link MAX_FAILED_LOGINS_PER_SOURCE}
 *   wrong passwords in one window of {@link SOURCE_WINDOW_MS}. A stranger's wrong passwords lock
 *   only the stranger's source: the operator's right password from another source still signs in.
 * - **The server** is locked for everyone for {@link SERVER_LOCKOUT_MS} after
 *   {@link MAX_FAILED_LOGINS_PER_SERVER} wrong passwords from all sources together in one window
 *   of {@link SERVER_WINDOW_MS}: the backstop against a guesser with many addresses.
 *
 * An attempt refused by a lock, or in a sign-in that has ended, is not checked and counts
 * nowhere, so it cannot extend a lock: every lock ends on time, and a locked source answers the
 * same, in the same time, whether its password was right or wrong. The source and server-wide
 * counts live in the OAuth database, so a restart keeps them and `oauth unlock` clears them; the
 * per-sign-in count is kept in memory for as long as the sign-in lives.
 */

/** Wrong passwords one sign-in accepts; the last of them ends the sign-in. */
export const MAX_PASSWORDS_PER_SIGN_IN = 3;

const MILLISECONDS_PER_MINUTE = 60_000;
const SOURCE_MINUTES = 15;
const SERVER_MINUTES = 60;

/** Wrong passwords from one source, in one window, that lock that source. */
export const MAX_FAILED_LOGINS_PER_SOURCE = 5;
/** The window a source's wrong passwords are counted in, from its first. */
export const SOURCE_WINDOW_MS = SOURCE_MINUTES * MILLISECONDS_PER_MINUTE;
/** How long a source's lock lasts. */
export const SOURCE_LOCKOUT_MS = SOURCE_MINUTES * MILLISECONDS_PER_MINUTE;

/**
 * Wrong passwords from all sources together, in one window, that lock sign-in for everyone. A
 * guesser with many addresses gets at most about this many guesses per {@link SERVER_LOCKOUT_MS},
 * and needs at least a fifth as many sources to make them before the window ends.
 */
export const MAX_FAILED_LOGINS_PER_SERVER = 100;
/** The window the server-wide count runs in, from its first wrong password. */
export const SERVER_WINDOW_MS = SERVER_MINUTES * MILLISECONDS_PER_MINUTE;
/** How long the server-wide lock lasts. */
export const SERVER_LOCKOUT_MS = SERVER_MINUTES * MILLISECONDS_PER_MINUTE;

/**
 * Sources counted at once. Each wrong password that adds a source also counts server-wide, and
 * the server-wide lock comes first, so in use fewer than {@link MAX_FAILED_LOGINS_PER_SERVER}
 * times two are counted at once. Past this bound, every source not counted already shares one
 * count ({@link SHARED_LOGIN_SOURCE}): a full table makes the limits stricter, never looser.
 */
export const MAX_COUNTED_LOGIN_SOURCES = 1024;

/** The count every source shares once {@link MAX_COUNTED_LOGIN_SOURCES} are counted. */
export const SHARED_LOGIN_SOURCE = "*";

/** Who a lock holds against. */
export type LockScope = "source" | "server";

/** A lock in force. */
export interface LoginLock {
  /** The source's own lock, or the server-wide one. */
  readonly scope: LockScope;
  /** When it ends, in milliseconds since the epoch. */
  readonly lockedUntil: number;
}

/** What a password attempt came to. */
export type LoginOutcome =
  | { readonly kind: "accepted" }
  | {
      readonly kind: "refused";
      /** Wrong passwords this sign-in still accepts. */
      readonly signInAttemptsLeft: number;
      /** Wrong passwords before this source is locked. */
      readonly sourceAttemptsLeft: number;
    }
  | { readonly kind: "ended" }
  | ({ readonly kind: "locked" } & LoginLock);

/** One password attempt. */
export interface LoginAttempt {
  /** What was typed; never stored, logged or shown. */
  readonly password: string;
  /** The source's key (`ClientSourceResolver.sourceOf`). */
  readonly source: string;
  /** The sign-in (the library's interaction) and when it expires, in milliseconds. */
  readonly signIn: { readonly id: string; readonly expiresAt: number };
}

/** What the check needs. */
export interface OperatorLoginOptions {
  /** The open OAuth database. */
  readonly database: DatabaseSync;
  /** The operator password (`MCP_OAUTH_OPERATOR_PASSWORD`); only its digest is kept. */
  readonly password: string;
  /** The clock, in milliseconds since the epoch. */
  readonly now?: () => number;
}

/** How a count turns into a lock. */
interface LockRule {
  readonly maxFailures: number;
  readonly windowMs: number;
  readonly lockoutMs: number;
}

const SOURCE_RULE: LockRule = {
  maxFailures: MAX_FAILED_LOGINS_PER_SOURCE,
  windowMs: SOURCE_WINDOW_MS,
  lockoutMs: SOURCE_LOCKOUT_MS,
};
const SERVER_RULE: LockRule = {
  maxFailures: MAX_FAILED_LOGINS_PER_SERVER,
  windowMs: SERVER_WINDOW_MS,
  lockoutMs: SERVER_LOCKOUT_MS,
};

/** Checks the operator password against the sign-in, source and server-wide limits. */
export class OperatorLogin {
  private readonly database: DatabaseSync;
  private readonly expectedDigest: Buffer;
  private readonly now: () => number;
  private readonly signIns = new SignInFailures();

  /**
   * @param options - Database, password and clock.
   */
  constructor(options: OperatorLoginOptions) {
    this.database = options.database;
    this.expectedDigest = digest(options.password);
    this.now = options.now ?? Date.now;
  }

  /**
   * Decides one attempt and records it, all in one write transaction, so attempts made at the
   * same moment are counted one after the other. The password is compared, in constant time,
   * only when no limit refuses the attempt first.
   *
   * @param attempt - The password, its source and its sign-in.
   * @returns `accepted`; `refused` with the attempts left; `ended` when the sign-in has taken its
   *   last wrong password; or `locked`, also for the attempt that reached a lock.
   */
  check(attempt: LoginAttempt): LoginOutcome {
    return inTransaction(this.database, () => {
      const now = this.now();
      if (this.signIns.hasEnded(attempt.signIn.id)) {
        return { kind: "ended" };
      }
      const lock = this.lockAt(attempt.source, now);
      if (lock !== undefined) {
        return { kind: "locked", ...lock };
      }
      if (timingSafeEqual(digest(attempt.password), this.expectedDigest)) {
        removeSourceCounter(this.database, attempt.source);
        this.signIns.forget(attempt.signIn.id);
        return { kind: "accepted" };
      }
      return this.recordFailure(attempt, now);
    });
  }

  /**
   * The lock that holds against a source, so the page can say so before anything is typed.
   *
   * @param source - The source's key.
   * @returns The server-wide lock first, then the source's own; `undefined` when none holds.
   */
  lockFor(source: string): LoginLock | undefined {
    return inTransaction(this.database, () => this.lockAt(source, this.now()));
  }

  /** The lock in force against a source at a time, if any. */
  private lockAt(source: string, now: number): LoginLock | undefined {
    const server = readServerCounter(this.database);
    if (isLocked(server, now)) {
      return { scope: "server", lockedUntil: server.lockedUntil };
    }
    const key = this.counterKey(source, now);
    const counter = readSourceCounter(this.database, key) ?? EMPTY_LOGIN_COUNTER;
    return isLocked(counter, now)
      ? { scope: "source", lockedUntil: counter.lockedUntil }
      : undefined;
  }

  /** Counts a wrong password in its sign-in, for its source and server-wide. */
  private recordFailure(attempt: LoginAttempt, now: number): LoginOutcome {
    const key = this.counterKey(attempt.source, now);
    const source = countFailure(readSourceCounter(this.database, key), now, SOURCE_RULE);
    writeSourceCounter(this.database, key, source);
    const server = countFailure(readServerCounter(this.database), now, SERVER_RULE);
    writeServerCounter(this.database, server);
    const signInAttemptsLeft = this.signIns.recordFailure(attempt.signIn, now);
    if (isLocked(server, now)) {
      return { kind: "locked", scope: "server", lockedUntil: server.lockedUntil };
    }
    if (isLocked(source, now)) {
      return { kind: "locked", scope: "source", lockedUntil: source.lockedUntil };
    }
    if (signInAttemptsLeft === 0) {
      return { kind: "ended" };
    }
    const sourceAttemptsLeft = MAX_FAILED_LOGINS_PER_SOURCE - source.failures;
    return { kind: "refused", signInAttemptsLeft, sourceAttemptsLeft };
  }

  /**
   * The key a source is counted under: its own when it has a count or the table has room, after
   * forgetting counts that no longer matter; otherwise the shared one.
   */
  private counterKey(source: string, now: number): string {
    if (readSourceCounter(this.database, source) !== undefined) {
      return source;
    }
    removeIdleSourceCounters(this.database, { windowEndedBy: now - SOURCE_WINDOW_MS, now });
    const counted = countSourceCounters(this.database, SHARED_LOGIN_SOURCE);
    return counted < MAX_COUNTED_LOGIN_SOURCES ? source : SHARED_LOGIN_SOURCE;
  }
}

/** A counter whose lock holds at a time. */
type LockedCounter = LoginCounter & { readonly lockedUntil: number };

/** Whether a counter's lock holds at a time. */
function isLocked(counter: LoginCounter, now: number): counter is LockedCounter {
  return counter.lockedUntil !== undefined && counter.lockedUntil > now;
}

/**
 * A counter after one more wrong password: counted in its window, or in a new one when the last
 * has ended; locked, with the count cleared, when it reaches the rule's limit.
 */
function countFailure(
  counter: LoginCounter | undefined,
  now: number,
  rule: LockRule,
): LoginCounter {
  const open = counter !== undefined && hasOpenWindow(counter, now, rule) ? counter : undefined;
  const failures = (open?.failures ?? 0) + 1;
  if (failures >= rule.maxFailures) {
    return { failures: 0, lockedUntil: now + rule.lockoutMs };
  }
  return { failures, windowStartedAt: open?.windowStartedAt ?? now };
}

/** Whether a counter's window of wrong passwords has started and not yet ended. */
function hasOpenWindow(counter: LoginCounter, now: number, rule: LockRule): boolean {
  return counter.windowStartedAt !== undefined && now - counter.windowStartedAt < rule.windowMs;
}

/** One sign-in's wrong passwords, and when the sign-in expires. */
interface SignInEntry {
  failures: number;
  readonly expiresAt: number;
}

/**
 * Wrong passwords per sign-in, in memory, for as long as each sign-in lives. At most as many
 * sign-ins are counted as the store keeps interactions; the ceiling on new sign-ins keeps fewer
 * alive than that. If the table were ever full, a sign-in it cannot count ends at its first
 * wrong password: stricter, never looser.
 */
class SignInFailures {
  private readonly entries = new Map<string, SignInEntry>();

  /** Whether a sign-in has taken its last wrong password. */
  hasEnded(id: string): boolean {
    return (this.entries.get(id)?.failures ?? 0) >= MAX_PASSWORDS_PER_SIGN_IN;
  }

  /** Counts a wrong password; returns how many more the sign-in accepts. */
  recordFailure(signIn: LoginAttempt["signIn"], now: number): number {
    const entry = this.entries.get(signIn.id) ?? this.newEntry(signIn.expiresAt, now);
    if (entry === undefined) {
      return 0;
    }
    entry.failures += 1;
    this.entries.set(signIn.id, entry);
    return MAX_PASSWORDS_PER_SIGN_IN - entry.failures;
  }

  /** Forgets a sign-in that has succeeded. */
  forget(id: string): void {
    this.entries.delete(id);
  }

  /** A new entry, after forgetting expired sign-ins when full; `undefined` when still full. */
  private newEntry(expiresAt: number, now: number): SignInEntry | undefined {
    if (this.entries.size >= MAX_INTERACTIONS) {
      this.forgetExpired(now);
    }
    return this.entries.size < MAX_INTERACTIONS ? { failures: 0, expiresAt } : undefined;
  }

  /** Forgets every sign-in that has expired. */
  private forgetExpired(now: number): void {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(id);
      }
    }
  }
}

/** The fixed-length digest compared in constant time. */
function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}
