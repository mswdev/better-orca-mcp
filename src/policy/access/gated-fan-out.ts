/**
 * The same curated call on several targets at once, through the policy gate. See the developer
 * note at the top of `curated-operation.ts` for how tools use it.
 */

import type { OperationAddress } from "../../catalog/operation.js";
import { FAN_OUT_TIMEOUT_CODE, type FanOutResult, fanOut } from "../../fleet/fan-out.js";
import type { Target } from "../../fleet/target.js";
import type { CuratedInput, CuratedOperation } from "./curated-operation.js";
import { callGated, type GatedCaller, type GatedOutcome } from "./gated-call.js";

/** One call to run on every target. */
export interface GatedFanOutRequest<Answer> {
  /** Targets from `resolveTargets`, in the order results should come back. */
  readonly targets: readonly Target[];
  readonly operation: CuratedOperation<Answer>;
  readonly input?: CuratedInput;
  /** How long each target gets (`ORCA_MCP_TARGET_TIMEOUT_MS`). */
  readonly timeoutMs: number;
}

/** The message for a target whose call failed in a way nothing described. */
const UNEXPECTED_FAILURE_MESSAGE = "The call to this target failed unexpectedly.";

/**
 * Runs one curated operation on every target at once. One slow, failing or denied target never
 * fails the others: each target gets its own outcome, and a target that runs out of time gets a
 * `timeout` failure while its call is cancelled.
 *
 * @param caller - Who is calling, for which tool; its abort signal cancels every call.
 * @param request - Targets, operation, arguments and the per-target timeout.
 * @returns One outcome per target, in the order the targets were given.
 * @example
 * const outcomes = await fanOutGated(caller, { targets, operation, timeoutMs: 15_000 });
 */
export async function fanOutGated<Answer>(
  caller: GatedCaller,
  request: GatedFanOutRequest<Answer>,
): Promise<GatedOutcome<Answer>[]> {
  const results = await fanOut(
    request.targets,
    (target, signal) =>
      callGated(
        { ...caller, signal: withCallerSignal(caller.signal, signal) },
        {
          target,
          operation: request.operation,
          input: request.input,
          timeoutMs: request.timeoutMs,
        },
      ),
    { timeoutMs: request.timeoutMs },
  );
  return results.map((result) => toOutcome(result, request.operation.address));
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
  return {
    status: "failed",
    target: result.target,
    failure: isTimeout
      ? { code: "timeout", message: result.error.message, operation, retryable: true }
      : { code: "internal", message: UNEXPECTED_FAILURE_MESSAGE, operation, retryable: false },
  };
}
