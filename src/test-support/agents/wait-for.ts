/**
 * TEST SUPPORT ONLY: waits on observable state in the harness (an agent row, an inbox row, a line
 * a stub printed), never on a fixed sleep. Every wait has a deadline and names what it waited for.
 */

/** How long a wait gives up after, unless the caller says otherwise. */
export const DEFAULT_WAIT_TIMEOUT_MS = 30_000;
/** How often a wait looks again. */
export const DEFAULT_WAIT_INTERVAL_MS = 250;

/** Options for one wait. */
export interface WaitOptions {
  /** Says what the wait is for, as in "agent list to show the stub"; it goes in the error. */
  waitingFor: string;
  timeoutMs?: number;
  intervalMs?: number;
}

/** A wait ran out of time. Its message names what it waited for and what it saw last. */
export class HarnessWaitError extends Error {}

/**
 * Calls `probe` until it returns a value other than `undefined`, then returns that value.
 *
 * @param probe - Looks once; returns `undefined` while the state is not there yet.
 * @param options - What the wait is for, its deadline and its interval.
 * @returns The first value the probe returned.
 * @throws HarnessWaitError when the deadline passes; a probe's own error ends the wait at once.
 * @example
 * const row = await waitFor(async () => (await listAgents()).find(isStub), {
 *   waitingFor: "agent list to show the stub",
 * });
 */
export async function waitFor<Value>(
  probe: () => Promise<Value | undefined>,
  options: WaitOptions,
): Promise<Value> {
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS);
  for (;;) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() >= deadline) {
      throw new HarnessWaitError(`timed out waiting for ${options.waitingFor}`);
    }
    await pause(options.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS);
  }
}

/** Resolves after `milliseconds`. Only `waitFor` uses it, between two looks. */
function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
