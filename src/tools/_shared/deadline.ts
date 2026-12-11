import { ToolError } from "./tool-error.js";

/**
 * One time limit for a whole tool call that waits: every read and every pause inside the call
 * takes what is left of it, so the call ends close to its limit however many steps it takes.
 */

/** A clock in milliseconds; the monotonic `performance.now` outside tests. */
export type Clock = () => number;

/** The monotonic clock. */
export const MONOTONIC_CLOCK: Clock = () => performance.now();

/** Pauses for a time, or until the signal aborts; the default is a real timer. */
export type Sleeper = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

/** How a tool that polls keeps time: the clock behind its deadline, and how it pauses. */
export interface PollTiming {
  /** Builds the deadline for one call. */
  readonly startDeadline: (durationMs: number) => Deadline;
  readonly sleep: Sleeper;
}

/** The message of a wait the client cancelled. */
const CANCELLED_MESSAGE = "The client cancelled the call.";

/** A time limit that started when it was made. */
export class Deadline {
  private readonly endsAt: number;

  /**
   * @param durationMs - How long from now the limit is.
   * @param clock - The clock; monotonic by default.
   */
  constructor(
    durationMs: number,
    private readonly clock: Clock = MONOTONIC_CLOCK,
  ) {
    this.endsAt = clock() + durationMs;
  }

  /** Milliseconds left, never below zero. */
  remainingMs(): number {
    return Math.max(0, this.endsAt - this.clock());
  }

  /** Whether the limit has passed. */
  hasPassed(): boolean {
    return this.remainingMs() === 0;
  }
}

/**
 * Pauses for a time with a real timer; an abort ends the pause at once.
 *
 * @param milliseconds - How long to pause.
 * @param signal - Ends the pause early when it aborts.
 * @returns Resolves when the pause ends, whether by time or by abort.
 */
export const realSleep: Sleeper = (milliseconds, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
    function finish(): void {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    }
  });

/**
 * Throws the tool's `cancelled` error when the client has cancelled the call.
 *
 * @param signal - The request's abort signal.
 * @throws ToolError `cancelled` when the signal has aborted.
 */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new ToolError({ code: "cancelled", message: CANCELLED_MESSAGE, retryable: false });
  }
}

/** The real clock and timer. */
export const REAL_POLL_TIMING: PollTiming = {
  startDeadline: (durationMs) => new Deadline(durationMs),
  sleep: realSleep,
};
