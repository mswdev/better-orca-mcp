import { type CallContext, callError } from "../_shared/error-shaping.js";
import type { OrcaBackendError } from "../errors.js";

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
