import type { Target, TargetName } from "./target.js";
import type { TargetHealthError } from "./target-health.js";

/** One target's outcome. */
export type FanOutResult<Value> =
  | { readonly target: TargetName; readonly ok: true; readonly value: Value }
  | { readonly target: TargetName; readonly ok: false; readonly error: TargetHealthError };

/** The work to run on each target. Stop when `signal` aborts: the target's time is up. */
export type TargetTask<Value> = (target: Target, signal: AbortSignal) => Promise<Value>;

/** Limits and error handling for {@link fanOut}. */
export interface FanOutOptions {
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`). */
  readonly timeoutMs: number;
  /**
   * Turns a thrown value into a client-safe error. The default says only that the call failed,
   * because an arbitrary error's message may hold anything.
   */
  readonly describeError?: (error: unknown) => TargetHealthError;
}

/** The error code for a target that ran out of time. */
export const FAN_OUT_TIMEOUT_CODE = "timeout";
/** What the timer resolves with; a symbol, so no task result can be mistaken for it. */
const TIMED_OUT: unique symbol = Symbol("timed out");
const UNKNOWN_FAILURE: TargetHealthError = {
  code: "internal",
  message: "The call to this target failed.",
};

/**
 * Runs the same work on every target at once and collects every outcome. One target failing or
 * running out of time never fails the others: the result always has one entry per target, in the
 * order given.
 *
 * @param targets - Where to run.
 * @param task - The work; it gets each target and a signal that aborts at its timeout.
 * @param options - Per-target timeout and error description.
 * @returns One result per target.
 * @example const results = await fanOut(await registry.list(), (target, signal) => probe(target, signal), { timeoutMs: 15_000 });
 */
export function fanOut<Value>(
  targets: readonly Target[],
  task: TargetTask<Value>,
  options: FanOutOptions,
): Promise<FanOutResult<Value>[]> {
  return Promise.all(targets.map((target) => runOne(target, task, options)));
}

/** Runs the task on one target, giving up when its time is up. */
async function runOne<Value>(
  target: Target,
  task: TargetTask<Value>,
  options: FanOutOptions,
): Promise<FanOutResult<Value>> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), options.timeoutMs);
  });
  try {
    const value = await Promise.race([task(target, controller.signal), timedOut]);
    if (value === TIMED_OUT) {
      controller.abort();
      return { target: target.name, ok: false, error: timeoutError(options.timeoutMs) };
    }
    return { target: target.name, ok: true, value };
  } catch (error) {
    const describe = options.describeError ?? (() => UNKNOWN_FAILURE);
    return { target: target.name, ok: false, error: describe(error) };
  } finally {
    clearTimeout(timer);
  }
}

/** The error for a target that ran out of time. */
function timeoutError(timeoutMs: number): TargetHealthError {
  return {
    code: FAN_OUT_TIMEOUT_CODE,
    message: `The target did not answer within ${timeoutMs} ms.`,
  };
}
