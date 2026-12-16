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
 * form this server cannot read, or with more than it reads or checks for secrets, although it
 * reported success (`unexpected_answer`), or something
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
 * started. Only for an operation classed `read`; a check that is not a read gets
 * {@link ACTING_CHECK_NOT_FINISHED_SENTENCE}.
 */
export const CHECK_NOT_FINISHED_SENTENCE = "A read this tool makes before it acts did not finish.";

/**
 * Said in place of a failed check's own words when the check is not a read and was cut off. It
 * makes no claim about what the check did: the caller adds that.
 */
export const ACTING_CHECK_NOT_FINISHED_SENTENCE =
  "A check this tool makes before it acts did not finish.";

/**
 * Codes after which the call did not run: this server refused the arguments before it started or
 * dialled anything (`target_selection_rejected`), or no backend could take the call
 * (`backend_unavailable`).
 */
const DID_NOT_RUN_CODES: ReadonlySet<string> = new Set([
  "target_selection_rejected",
  "backend_unavailable",
]);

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
 * Whether a failed action call may still have taken effect. A call this server never started
 * (it waited in line for a slot until its time ran out or its caller cancelled it) did not: only
 * the backend's own flag says so, never anything Orca sends, so a call that started and was then
 * cut off is still unknown.
 *
 * @param failure - The failure of the call that acts.
 * @returns True when the action may have happened.
 */
export function isActionOutcomeUnknown(failure: GatedFailure): boolean {
  if (failure.serverNeverStarted === true) {
    return false;
  }
  if (OUTCOME_UNKNOWN_CODES.has(failure.code)) {
    return true;
  }
  return failure.orcaCode !== undefined && ORCA_OUTCOME_UNKNOWN_CODES.has(failure.orcaCode);
}

/**
 * The tool error for the call that acts. A denial, arguments refused before the call, a call this
 * server never started, or Orca's own refusal did nothing (`effect: none`); a call never started
 * keeps this server's words, which say it did not run. A failure after which the action may have happened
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
 * Whether a failure is one this server made before the target's Orca was asked: its code is one
 * whose fixed words claim no effect (`orca_error`, `invalid_arguments`, `not_supported`,
 * `target_unauthenticated`, `incompatible_protocol`), and it carries neither Orca's code nor
 * Orca's explanation. The backend keeps Orca's code whenever it is a plain code, and every code
 * Orca's runtime and CLI answer with at the pinned commit is one (`ORCA_CODE_PATTERN` in
 * `src/backend/_shared/error-shaping.ts`). One exception remains possible: a CLI envelope that
 * says `ok: false` with no code and no message, which Orca's own `printResult` never writes.
 *
 * @param failure - The failure.
 * @returns True when this server refused the call itself.
 */
export function isRefusedByThisServer(
  failure: Pick<GatedFailure, "code" | "orcaCode" | "untrustedMessage">,
): boolean {
  return (
    NO_EFFECT_CLAIM_CODES.has(failure.code) &&
    failure.orcaCode === undefined &&
    failure.untrustedMessage === undefined
  );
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
  return !isRefusedByThisServer(failure);
}

/**
 * Whether a failed call to an operation that may change something may have taken effect: it is
 * not classed `read` (an unclassified operation counts as one that may change anything), and its
 * outcome is unknown ({@link isActionOutcomeUnknown}). The one rule the run tools, a script's
 * calls and the tools that act share: a call this server never started, and any read, are never
 * such a call.
 *
 * @param failure - The failure.
 * @param operationClass - The class the gate applied, or undefined for an unclassified operation.
 * @returns True when the call may have taken effect, so a retry may make it happen twice.
 */
export function mayHaveTakenEffect(
  failure: GatedFailure,
  operationClass: OperationClass | undefined,
): boolean {
  return operationClass !== "read" && isActionOutcomeUnknown(failure);
}

/**
 * The sentence a run tool and a script's call add to a failed call's words: that it may have
 * taken effect and should be checked before a retry ({@link OUTCOME_UNKNOWN_SENTENCE}), or else
 * that earlier steps may have completed ({@link EARLIER_STEPS_SENTENCE}); none for a read, or a
 * call that did not run.
 *
 * @param failure - The failure.
 * @param operationClass - The class the gate applied, or undefined for an unclassified operation.
 * @returns The sentence, or undefined when none applies.
 */
export function failedCallSentence(
  failure: GatedFailure,
  operationClass: OperationClass | undefined,
): string | undefined {
  if (mayHaveTakenEffect(failure, operationClass)) {
    return OUTCOME_UNKNOWN_SENTENCE;
  }
  return mayHaveCompletedEarlierSteps(failure, operationClass) ? EARLIER_STEPS_SENTENCE : undefined;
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

/** What a tool says when a check it makes before it acts, and that is not a read, fails. */
export interface ActingCheckWords {
  /**
   * What the check may have done once it reached the target, said only then: for example that
   * listing an agent's models may have run the agent's CLI.
   */
  readonly mayHaveRun: string;
  /** What the tool certainly did not do, said every time: for example that no agent was launched. */
  readonly notDone: string;
}

/**
 * The tool error for a check that runs before the action and is not classed `read`, so it may do
 * something on the target once it gets there. When the gate refused it, or it failed before it
 * reached the target, nothing happened (`effect: none`). Otherwise the check may have done what
 * {@link ActingCheckWords.mayHaveRun} says, so the error is `effect: partial`, says that, and says
 * what was certainly not done. A check that was cut off is described as unfinished, never in
 * words that say it may have taken effect, which a client would read as the action.
 *
 * @param refusal - The denied or failed outcome of the check.
 * @param words - What the check may have done, and what the tool did not do.
 * @returns The error to throw; retryable as the check's own failure is, since nothing would happen
 *   twice that a retry should fear.
 */
export function toolErrorFromActingCheckRefusal(
  refusal: GatedRefusal,
  words: ActingCheckWords,
): ToolError {
  const { details } = toolErrorFromRefusal(refusal);
  if (refusal.status === "denied" || neverReachedTarget(refusal.failure)) {
    return new ToolError({
      ...details,
      message: `${details.message} ${words.notDone}`,
      effect: "none",
    });
  }
  const lead = isCutOff(refusal.failure) ? ACTING_CHECK_NOT_FINISHED_SENTENCE : details.message;
  const message = `${lead} ${words.mayHaveRun} ${words.notDone}`;
  return new ToolError({ ...details, message, effect: "partial" });
}

/** Whether a failed call never reached the target: refused by this server, or never started. */
function neverReachedTarget(failure: GatedFailure): boolean {
  return (
    DID_NOT_RUN_CODES.has(failure.code) ||
    failure.serverNeverStarted === true ||
    isRefusedByThisServer(failure)
  );
}

/**
 * Whether a failed call was cut off, so its words say it may have taken effect. An answer this
 * server could not read (`unexpected_answer`) came back whole: its words say the call ran.
 */
function isCutOff(failure: GatedFailure): boolean {
  return failure.code !== "unexpected_answer" && isActionOutcomeUnknown(failure);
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
