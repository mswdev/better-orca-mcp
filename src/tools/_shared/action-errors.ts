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
