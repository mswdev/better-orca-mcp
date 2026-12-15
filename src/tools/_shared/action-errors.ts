import type { OperationClass } from "../../catalog/operation.js";
import type { GatedFailure, GatedRefusal } from "../../policy/access/gated-call.js";
import { type ActionEffect, ToolError, toolErrorFromRefusal } from "./tool-error.js";

/**
 * Errors for the call that acts (sends a message, types input, starts an agent). A read that
 * fails can simply be retried; an action that fails may still have happened, and a retry would
 * then do it twice. So every action error says what the action did (`effect`), and an action
 * whose outcome is unknown is never reported as retryable.
 */

/**
 * Failure codes after which the action may have happened: the call was cut off (`timeout`,
 * `cancelled`), the connection was lost while it ran (`target_unreachable`), Orca answered in a
 * form this server cannot read although it reported success (`unexpected_answer`), or something
 * unexpected went wrong in between (`internal`).
 */
const OUTCOME_UNKNOWN_CODES: ReadonlySet<string> = new Set([
  "timeout",
  "cancelled",
  "target_unreachable",
  "unexpected_answer",
  "internal",
]);

/**
 * Orca's own codes for a mutation whose outcome its client could not learn: the CLI says "the
 * message may have been accepted" for the first three (`SEND_OUTCOME_UNKNOWN_CODES` in
 * `src/cli/agents/agent-send-wait.ts`), and a launch reports the last with `launchOutcome:
 * unknown` (pinned commit).
 */
const ORCA_OUTCOME_UNKNOWN_CODES: ReadonlySet<string> = new Set([
  "runtime_timeout",
  "runtime_unavailable",
  "operation_unknown",
  "agent_session_operation_unknown",
]);

/** Added to the message of an action whose outcome is unknown. */
export const OUTCOME_UNKNOWN_SENTENCE =
  "It may have taken effect: check before you retry, or it may happen twice.";

/**
 * Added by `orca_run_write`, and by a script's `orca.run`, to a failure the target's Orca refused or
 * reported, for an operation that may change something. Their fixed words make no claim about the
 * effect: one command can make several runtime requests, and a later one can be refused after an
 * earlier one took effect.
 */
export const EARLIER_STEPS_SENTENCE =
  "An operation made of several steps may have completed some of them before it failed, so check before you retry a change.";

/**
 * Said in place of a failed read's own words when the read ran before an action and was cut off
 * (its words would say it may have taken effect): a read changes nothing, and the action never
 * started.
 */
export const CHECK_NOT_FINISHED_SENTENCE = "A read this tool makes before it acts did not finish.";

/**
 * Codes whose fixed words claim no effect, because the target's Orca refused or reported the
 * failure (`DEFAULT_ORCA_BACKEND_ERROR_MESSAGES`).
 */
const NO_EFFECT_CLAIM_CODES: ReadonlySet<string> = new Set([
  "orca_error",
  "invalid_arguments",
  "not_supported",
  "target_unauthenticated",
  "incompatible_protocol",
]);

/**
 * Whether a failed action call may still have taken effect.
 *
 * @param failure - The failure of the call that acts.
 * @returns True when the action may have happened.
 */
export function isActionOutcomeUnknown(failure: GatedFailure): boolean {
  if (OUTCOME_UNKNOWN_CODES.has(failure.code)) {
    return true;
  }
  return failure.orcaCode !== undefined && ORCA_OUTCOME_UNKNOWN_CODES.has(failure.orcaCode);
}

/**
 * The tool error for the call that acts. A denial, arguments refused before the call, or Orca's
 * own refusal did nothing (`effect: none`). A failure after which the action may have happened
 * is `effect: unknown`, never retryable, and says so.
 *
 * @param refusal - The denied or failed outcome of the action call.
 * @returns The error to throw.
 */
export function toolErrorFromActionRefusal(refusal: GatedRefusal): ToolError {
  const { details } = toolErrorFromRefusal(refusal);
  if (refusal.status === "denied" || !isActionOutcomeUnknown(refusal.failure)) {
    return new ToolError({ ...details, effect: "none" });
  }
  const message = `${details.message} ${OUTCOME_UNKNOWN_SENTENCE}`;
  return new ToolError({ ...details, message, retryable: false, effect: "unknown" });
}

/**
 * Whether a failed call's error gets {@link EARLIER_STEPS_SENTENCE}: the failure's words claim no
 * effect, the target's Orca gave it (it carries Orca's code or explanation, so the call reached
 * the target), and the operation is not classed `read`. An unclassified operation may change
 * anything, so it counts as not `read`.
 *
 * @param failure - The failure.
 * @param operationClass - The class the gate applied, or undefined for an unclassified operation.
 * @returns True when an earlier step may have taken effect.
 */
export function mayHaveCompletedEarlierSteps(
  failure: Pick<GatedFailure, "code" | "orcaCode" | "untrustedMessage">,
  operationClass: OperationClass | undefined,
): boolean {
  if (operationClass === "read" || !NO_EFFECT_CLAIM_CODES.has(failure.code)) {
    return false;
  }
  return failure.orcaCode !== undefined || failure.untrustedMessage !== undefined;
}

/**
 * The tool error for a read that runs before the action and did not succeed: the action never
 * started (`effect: none`), and the sentence says what was not done. A read that was cut off is
 * described as unfinished, never in words that say it may have taken effect.
 *
 * @param refusal - The denied or failed outcome of the read.
 * @param sentence - Appended to the message, saying what was not done.
 * @returns The error to throw.
 */
export function toolErrorFromCheckRefusal(refusal: GatedRefusal, sentence: string): ToolError {
  const { details } = toolErrorFromRefusal(refusal);
  const isCutOff = refusal.status === "failed" && isActionOutcomeUnknown(refusal.failure);
  const words = isCutOff ? CHECK_NOT_FINISHED_SENTENCE : details.message;
  return new ToolError({ ...details, message: `${words} ${sentence}`, effect: "none" });
}

/**
 * A copy of a tool error with what the action did and an added sentence.
 *
 * @param error - The error.
 * @param effect - What the action did.
 * @param sentence - Appended to the message, saying what was and was not done.
 * @returns The new error, never retryable.
 */
export function withActionEffect(
  error: ToolError,
  effect: ActionEffect,
  sentence: string,
): ToolError {
  const message = `${error.details.message} ${sentence}`;
  return new ToolError({ ...error.details, message, retryable: false, effect });
}
