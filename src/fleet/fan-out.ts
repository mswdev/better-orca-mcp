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
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`), counted from when its work starts. */
  readonly timeoutMs: number;
  /**
   * How many targets are worked on at once; every target at once when omitted. The rest wait
   * their turn, and waiting never counts against a target's time.
   */
  readonly concurrency?: number;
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
 * Runs the same work on every target and collects every outcome. One target failing or running
 * out of time never fails the others: the result always has one entry per target, in the order
 * given.
 *
 * Each target's time starts when its own work starts, never when the fan-out starts, so a
 * healthy target is never reported as timed out because others were slow: with `concurrency`
 * set, a target that waits for a free place behind slow ones still gets its full time. The whole
 * fan-out therefore ends within {@link fanOutBoundMs}: one timeout per round of `concurrency`
 * targets. Whatever the task does inside its time (a backend's own queue, say) is its business.
 *
 * @param targets - Where to run.
 * @param task - The work; it gets each target and a signal that aborts at its timeout.
 * @param options - Per-target timeout, how many targets at once, and error description.
 * @returns One result per target.
 * @throws Error when `concurrency` is given and is not a positive integer.
 * @example const results = await fanOut(await registry.list(), (target, signal) => probe(target, signal), { timeoutMs: 15_000 });
 */
export async function fanOut<Value>(
  targets: readonly Target[],
  task: TargetTask<Value>,
  options: FanOutOptions,
): Promise<FanOutResult<Value>[]> {
  const results: FanOutResult<Value>[] = [];
  let nextIndex = 0;
  const work = async (): Promise<void> => {
    for (let index = nextIndex++; index < targets.length; index = nextIndex++) {
      results[index] = await runOne(targets[index] as Target, task, options);
    }
  };
  const lanes = Math.min(concurrencyOf(options, targets.length), targets.length);
  await Promise.all(Array.from({ length: lanes }, work));
  return results;
}

/**
 * The longest a {@link fanOut} over `targetCount` targets takes: one target timeout for each
 * round of `concurrency` targets (plus the time to start and settle the work).
 *
 * @param targetCount - How many targets.
 * @param options - The fan-out's timeout and concurrency.
 * @returns The bound in milliseconds; 0 for no targets.
 * @example fanOutBoundMs(6, { timeoutMs: 15_000, concurrency: 4 }) // 30_000
 */
export function fanOutBoundMs(targetCount: number, options: FanOutOptions): number {
  const rounds = Math.ceil(targetCount / concurrencyOf(options, targetCount));
  return rounds * options.timeoutMs;
}

/** How many targets run at once: the option, or all of them. */
function concurrencyOf(options: FanOutOptions, targetCount: number): number {
  const { concurrency } = options;
  if (concurrency === undefined) {
    return Math.max(targetCount, 1);
  }
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("The fan-out concurrency must be a positive integer");
  }
  return concurrency;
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
