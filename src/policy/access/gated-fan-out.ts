/**
 * The same curated call on several targets at once, through the policy gate. See the developer
 * note at the top of `curated-operation.ts` for how tools use it.
 */

import type { OperationAddress } from "../../catalog/operation.js";
import { FAN_OUT_TIMEOUT_CODE, type FanOutResult, fanOut } from "../../fleet/fan-out.js";
import type { Target } from "../../fleet/target.js";
import type { CuratedInput, CuratedOperation } from "./curated-operation.js";
import { callGated, type GatedCaller, type GatedOutcome } from "./gated-call.js";

/** Where to fan out, and the limits. */
export interface GatedFanOutScope {
  /** Targets from `resolveTargets`, in the order results should come back. */
  readonly targets: readonly Target[];
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`), from when its work starts. */
  readonly timeoutMs: number;
  /**
   * How many targets are worked on at once; every target at once when omitted. Tools pass
   * `ORCA_MCP_CLI_CONCURRENCY`. See `fanOut` for why waiting never costs a target its time.
   */
  readonly concurrency?: number;
}

/** One call to run on every target. */
export interface GatedFanOutRequest<Answer> extends GatedFanOutScope {
  readonly operation: CuratedOperation<Answer>;
  readonly input?: CuratedInput;
}

/**
 * The gated work for one target: one or more `callGated` calls, made with the caller given (its
 * signal aborts when the target's time is up) and `timeoutMs` as each call's timeout.
 */
export type GatedTargetTask<Answer> = (
  caller: GatedCaller,
  target: Target,
) => Promise<GatedOutcome<Answer>>;

/** The message for a target whose call failed in a way nothing described. */
const UNEXPECTED_FAILURE_MESSAGE = "The call to this target failed unexpectedly.";

/**
 * Runs one curated operation on every target. One slow, failing or denied target never fails the
 * others: each target gets its own outcome, and a target that runs out of time gets a `timeout`
 * failure while its call is cancelled. A target's time starts when its call starts, so a healthy
 * target is never timed out by others' slowness; the whole fan-out ends within `fanOutBoundMs`.
 *
 * @param caller - Who is calling, for which tool; its abort signal cancels every call.
 * @param request - Targets, operation, arguments, the per-target timeout and concurrency.
 * @returns One outcome per target, in the order the targets were given.
 * @example
 * const outcomes = await fanOutGated(caller, { targets, operation, timeoutMs: 15_000 });
 */
export function fanOutGated<Answer>(
  caller: GatedCaller,
  request: GatedFanOutRequest<Answer>,
): Promise<GatedOutcome<Answer>[]> {
  const { operation, input, timeoutMs } = request;
  return fanOutGatedTask(
    caller,
    request,
    (targetCaller, target) => callGated(targetCaller, { target, operation, input, timeoutMs }),
    operation.address,
  );
}

/**
 * Runs gated work of several calls on every target, under one per-target timeout: for a tool
 * that needs more than one call per target (the agent inventory). The same guarantees as
 * {@link fanOutGated}.
 *
 * @param caller - Who is calling, for which tool; its abort signal cancels every call.
 * @param scope - Targets, the per-target timeout and how many targets at once.
 * @param task - The work for one target.
 * @param operation - The operation a timeout or unexpected failure is reported against.
 * @returns One outcome per target, in the order the targets were given.
 * @example
 * const outcomes = await fanOutGatedTask(caller, { targets, timeoutMs }, (c, target) =>
 *   readAgentInventory(c, { target, timeoutMs }), AGENT_LIST_OPERATION.address);
 */
export async function fanOutGatedTask<Answer>(
  caller: GatedCaller,
  scope: GatedFanOutScope,
  task: GatedTargetTask<Answer>,
  operation: OperationAddress,
): Promise<GatedOutcome<Answer>[]> {
  const results = await fanOut(
    scope.targets,
    (target, signal) =>
      task({ ...caller, signal: withCallerSignal(caller.signal, signal) }, target),
    {
      timeoutMs: scope.timeoutMs,
      ...(scope.concurrency === undefined ? {} : { concurrency: scope.concurrency }),
      isNeverStarted: isNeverStartedOutcome,
    },
  );
  return results.map((result) => toOutcome(result, operation));
}

/** Whether a target's outcome says the server never started its call (the backend's own flag). */
function isNeverStartedOutcome<Answer>(outcome: GatedOutcome<Answer>): boolean {
  return outcome.status === "failed" && outcome.failure.serverNeverStarted === true;
}

/** The per-target signal, also aborted when the caller's own signal aborts. */
function withCallerSignal(callerSignal: AbortSignal | undefined, signal: AbortSignal): AbortSignal {
  return callerSignal === undefined ? signal : AbortSignal.any([callerSignal, signal]);
}

/** A fan-out result as an outcome: a target that ran out of time, or whose call threw, failed. */
function toOutcome<Answer>(
  result: FanOutResult<GatedOutcome<Answer>>,
  operation: OperationAddress,
): GatedOutcome<Answer> {
  if (result.ok) {
    return result.value;
  }
  const isTimeout = result.error.code === FAN_OUT_TIMEOUT_CODE;
  // A target whose call the server never started (it waited for a slot all its time) keeps the
  // flag, so readers show it as not asked rather than as a target that did not answer.
  const neverStarted =
    result.error.serverNeverStarted === true ? { serverNeverStarted: true as const } : {};
  return {
    status: "failed",
    target: result.target,
    failure: isTimeout
      ? {
          code: "timeout",
          message: result.error.message,
          operation,
          retryable: true,
          ...neverStarted,
        }
      : { code: "internal", message: UNEXPECTED_FAILURE_MESSAGE, operation, retryable: false },
  };
}
