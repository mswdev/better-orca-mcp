/** The bounds every native subscription works within. */
export interface SubscriptionLimits {
  /** Open subscriptions allowed per target; one more is refused. */
  readonly maxPerTarget: number;
  /** Redials tried after a connection is lost, before giving up with `target_unreachable`. */
  readonly maxReconnectAttempts: number;
  /** The wait before the second redial; each later wait doubles. */
  readonly initialBackoffMs: number;
  /** The longest wait between redials. */
  readonly maxBackoffMs: number;
  /** How long `close()` waits for the socket to finish closing. */
  readonly closeWaitMs: number;
}

/**
 * The defaults. A lost connection is first classified with one `status.get`; when the runtime is
 * unreachable the redials wait 0, 0.5, 1, 2 and 4 seconds, so a restarting runtime (about 3 s in
 * the pinned server's harness) is back well within the attempts.
 */
export const DEFAULT_SUBSCRIPTION_LIMITS: SubscriptionLimits = {
  maxPerTarget: 16,
  maxReconnectAttempts: 5,
  initialBackoffMs: 500,
  maxBackoffMs: 8_000,
  closeWaitMs: 2_000,
};

/**
 * The wait before a redial: none for the first, then doubling from `initialBackoffMs`, capped.
 *
 * @param attempt - The redial's index, from 0.
 * @param limits - The limits.
 * @returns Milliseconds to wait.
 */
export function backoffDelayMs(attempt: number, limits: SubscriptionLimits): number {
  if (attempt === 0) {
    return 0;
  }
  return Math.min(limits.initialBackoffMs * 2 ** (attempt - 1), limits.maxBackoffMs);
}

/**
 * Waits, unless the signal aborts first.
 *
 * @param ms - Milliseconds to wait.
 * @param signal - Ends the wait early.
 * @returns Resolves after the wait, or as soon as the signal aborts.
 */
export function waitUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
