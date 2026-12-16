import { type CallContext, callError, neverStartedError } from "../_shared/error-shaping.js";
import type { OrcaBackendError } from "../errors.js";

/** What a call whose time ran out while it waited for a slot to its target tells its caller. */
const NOT_SENT_TIMEOUT_MESSAGE =
  "No slot to reach the target was free before the call's timeout; the call was not sent, so it can be retried.";
/** What a call cancelled while it waited for a slot to its target tells its caller. */
const NOT_SENT_CANCELLED_MESSAGE =
  "The call was cancelled while it waited for a slot to reach the target; it was not sent.";

/** The shortest wait handed to Orca, so a nearly spent deadline still gives a valid timeout. */
const MIN_REMAINING_MS = 1;

/**
 * One call's overall time limit and its caller's cancellation, as a single abort signal. Every
 * socket the call opens (the protocol check, the request, each staged part) gets this signal and
 * only the time that is left, so the whole call ends by the deadline. It remembers which of the
 * two fired, because both abort the same signal.
 */
export class CallDeadline {
  /** Aborts when the time is up or the caller cancels. */
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private readonly endsAt: number;
  private readonly timer: ReturnType<typeof setTimeout>;
  private hasTimedOut = false;
  /** Errors that reading an answer Orca had already given ended with. */
  private readonly answerErrors = new Set<unknown>();
  private readonly abortFromCaller = () => this.controller.abort();

  /**
   * Starts the clock.
   *
   * @param timeoutMs - The whole call's time limit.
   * @param callerSignal - The caller's cancellation, if any.
   */
  constructor(
    timeoutMs: number,
    private readonly callerSignal?: AbortSignal,
  ) {
    this.signal = this.controller.signal;
    this.endsAt = performance.now() + timeoutMs;
    this.timer = setTimeout(() => this.expire(), timeoutMs);
    if (callerSignal?.aborted) {
      this.controller.abort();
    }
    callerSignal?.addEventListener("abort", this.abortFromCaller, { once: true });
  }

  /** @returns The milliseconds left, at least 1. */
  remainingMs(): number {
    return Math.max(MIN_REMAINING_MS, Math.ceil(this.endsAt - performance.now()));
  }

  /**
   * The error for a call stopped by this deadline: `timeout` when the time ran out, else
   * `cancelled`.
   *
   * @param context - The call.
   * @returns The error.
   */
  abortError(context: CallContext): OrcaBackendError {
    return this.hasTimedOut ? callError(context, "timeout") : callError(context, "cancelled");
  }

  /**
   * The error for a call stopped by this deadline before its request was sent: `timeout` or
   * `cancelled` as {@link abortError} says, flagged as never started, in words that say so.
   *
   * @param context - The call.
   * @returns The error.
   */
  notSentError(context: CallContext): OrcaBackendError {
    return this.hasTimedOut
      ? neverStartedError(context, "timeout", NOT_SENT_TIMEOUT_MESSAGE)
      : neverStartedError(context, "cancelled", NOT_SENT_CANCELLED_MESSAGE);
  }

  /**
   * Notes an error that reading an answer Orca had already given ended with: the answer refused
   * for its size, or found invalid. Such an error keeps its own code and words whatever the clock
   * says, because Orca ran the call; the deadline's error is only for a call still waiting on Orca.
   *
   * @param error - What reading the answer threw.
   * @returns The same error, to throw.
   */
  answerFailed(error: unknown): unknown {
    this.answerErrors.add(error);
    return error;
  }

  /**
   * Whether the deadline, not Orca's answer, ended the call: it fired, and the error is not one
   * noted with {@link answerFailed}.
   *
   * @param error - What the call threw.
   * @returns True when the deadline's own error ({@link abortError}) is the call's.
   */
  hasEnded(error: unknown): boolean {
    return this.signal.aborted && !this.answerErrors.has(error);
  }

  /** Stops the clock and forgets the caller's signal. Call once the call has settled. */
  dispose(): void {
    clearTimeout(this.timer);
    this.callerSignal?.removeEventListener("abort", this.abortFromCaller);
  }

  /** The time ran out. */
  private expire(): void {
    this.hasTimedOut = !this.signal.aborted;
    this.controller.abort();
  }
}
