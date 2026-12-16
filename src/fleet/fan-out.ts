import type { Target, TargetName } from "./target.js";
import type { TargetHealthError } from "./target-health.js";

/** One target's outcome. */
export type FanOutResult<Value> =
  | { readonly target: TargetName; readonly ok: true; readonly value: Value }
  | { readonly target: TargetName; readonly ok: false; readonly error: TargetHealthError };

/** The work to run on each target. Stop when `signal` aborts: the target's time is up. */
export type TargetTask<Value> = (target: Target, signal: AbortSignal) => Promise<Value>;

/** Limits and error handling for {@link fanOut}, whose tasks give values of type `Value`. */
export interface FanOutOptions<Value = unknown> {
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
  /**
   * Whether a task's value says the server never started its call (it waited for a slot until it
   * was stopped). A thrown error says so through {@link describeError}'s `serverNeverStarted`.
   */
  isNeverStarted?(value: Value): boolean;
}

/** The error code for a target that ran out of time. */
export const FAN_OUT_TIMEOUT_CODE = "timeout";
/**
 * How long a target's work gets, once stopped at its timeout, to say how it ended: more than a
 * stopped Orca CLI run takes to settle, whatever happens (its grace period and pipe drain, 2.5 s).
 * A call stopped while it still waited for a slot ends at once. The wait starts at the stop, so it
 * is never due together with the timeout.
 */
export const FAN_OUT_STOP_MS = 3_000;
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
 * set, a target that waits for a free place behind slow ones still gets its full time. A target
 * still working at its timeout is stopped, and its report waits for the work to say how it ended,
 * at most {@link FAN_OUT_STOP_MS}. The whole fan-out therefore ends within {@link fanOutBoundMs}:
 * one timeout and one stop allowance per round of `concurrency` targets. Whatever the task does
 * inside its time (a backend's own queue, say) is its business.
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
  options: FanOutOptions<Value>,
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
 * The longest a {@link fanOut} over `targetCount` targets takes: for each round of `concurrency`
 * targets, one target timeout and the time its stopped work gets to end
 * ({@link FAN_OUT_STOP_MS}).
 *
 * @param targetCount - How many targets.
 * @param options - The fan-out's timeout and concurrency.
 * @returns The bound in milliseconds; 0 for no targets.
 * @example fanOutBoundMs(6, { timeoutMs: 15_000, concurrency: 4 }) // 36_000
 */
export function fanOutBoundMs(targetCount: number, options: FanOutOptions): number {
  const rounds = Math.ceil(targetCount / concurrencyOf(options, targetCount));
  return rounds * (options.timeoutMs + FAN_OUT_STOP_MS);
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

/** How a task ended: its value, or what it threw. */
type Settled<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: unknown };

/**
 * Runs the task on one target. When its time is up it stops the task and reads how the task ended,
 * as soon as it does, within {@link FAN_OUT_STOP_MS}: a task whose call the server never started
 * is reported as not asked, and any other as out of time. So the report never depends on whether
 * the call's own deadline or this timer fired first.
 */
async function runOne<Value>(
  target: Target,
  task: TargetTask<Value>,
  options: FanOutOptions<Value>,
): Promise<FanOutResult<Value>> {
  const controller = new AbortController();
  const work = settle(() => task(target, controller.signal));
  const ended = await withinTime(work, options.timeoutMs);
  if (ended !== TIMED_OUT) {
    return resultOf(target, ended, options);
  }
  controller.abort();
  const stopped = await withinTime(work, FAN_OUT_STOP_MS);
  const isNeverStarted = stopped !== TIMED_OUT && wasNeverStarted(stopped, options);
  const error = isNeverStarted ? notAskedError(options.timeoutMs) : timeoutError(options.timeoutMs);
  return { target: target.name, ok: false, error };
}

/** Starts a task and settles it into a promise that never rejects, also when it throws at once. */
async function settle<Value>(start: () => Promise<Value>): Promise<Settled<Value>> {
  try {
    return { ok: true, value: await start() };
  } catch (error) {
    return { ok: false, error };
  }
}

/** What the work ended with, or {@link TIMED_OUT} if it had not ended within `timeoutMs`. */
async function withinTime<Value>(
  work: Promise<Settled<Value>>,
  timeoutMs: number,
): Promise<Settled<Value> | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
  });
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** A finished task's result. */
function resultOf<Value>(
  target: Target,
  ended: Settled<Value>,
  options: FanOutOptions,
): FanOutResult<Value> {
  if (ended.ok) {
    return { target: target.name, ok: true, value: ended.value };
  }
  return { target: target.name, ok: false, error: describeWith(options)(ended.error) };
}

/** Whether a stopped task says the server never started its call. */
function wasNeverStarted<Value>(stopped: Settled<Value>, options: FanOutOptions<Value>): boolean {
  if (stopped.ok) {
    return options.isNeverStarted?.(stopped.value) === true;
  }
  return describeWith(options)(stopped.error).serverNeverStarted === true;
}

/** The options' error description, or the default that says only that the call failed. */
function describeWith(options: FanOutOptions): (error: unknown) => TargetHealthError {
  return options.describeError ?? (() => UNKNOWN_FAILURE);
}

/** The error for a target that ran out of time. */
function timeoutError(timeoutMs: number): TargetHealthError {
  return {
    code: FAN_OUT_TIMEOUT_CODE,
    message: `The target did not answer within ${timeoutMs} ms.`,
  };
}

/** The error for a target the server never asked: its call waited for a slot all its time. */
function notAskedError(timeoutMs: number): TargetHealthError {
  return {
    code: FAN_OUT_TIMEOUT_CODE,
    message: `This server had no free slot for an Orca CLI process within ${timeoutMs} ms, so the target was not asked.`,
    serverNeverStarted: true,
  };
}
