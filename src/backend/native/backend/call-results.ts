import type { OperationAddress } from "../../../catalog/operation.js";
import type { TargetName } from "../../../fleet/target.js";
import { redactValue } from "../../../redaction.js";
import { countAnswer, measureAnswer } from "../../_shared/answer-limits.js";
import { FREE_ANSWER_BYTES } from "../../_shared/answer-slots.js";
import type { AnswerRun } from "../../_shared/answer-turns.js";
import { splitAtByteLimit } from "../../_shared/output-cut.js";
import type { BackendResult, BackendResultMeta } from "../../backend.js";

/** One call in progress, for building its result. */
export interface CallInProgress {
  /** The call's target and operation. */
  readonly owner: { readonly target: TargetName; readonly operation: OperationAddress };
  readonly limitBytes: number;
  readonly startedAt: number;
}

/**
 * Builds the native backend's results: Orca's result redacted at the content level (ids and
 * cursors survive, secrets do not), whole when it fits the call's output limit, else the start of
 * its JSON text cut at the limit and marked `truncated`, exactly as the CLI backend cuts; the rest
 * is dropped.
 *
 * Orca's client has parsed the answer already, so it is counted as JSON before it is redacted, as
 * the CLI backend counts its output: one over `MAX_ANSWER_BYTES` (`measureAnswer`) or over
 * `ANSWER_TEXT_LIMITS` (`countAnswer`) is refused. Orca's client counts no line breaks, and a
 * one-frame answer of 8 MiB can hold four million of them; the local runtime's answers it does
 * not count at all. The redacted result is measured again, since redaction can lengthen text.
 *
 * Each of these is a step that waits for the call's turn (`AnswerRun`): counting, redacting and
 * building the result. An answer over `FREE_ANSWER_BYTES` is heavy: each of its steps takes a
 * grant of its own.
 */
export class CallResults {
  /**
   * The result of a call that Orca answered.
   *
   * @param value - Orca's `result`.
   * @param call - The call.
   * @param runtimeId - The answering runtime's id.
   * @returns The whole redacted result, or the start of its text.
   * @throws OrcaBackendError (`answerTooLargeError`) when the result is over `MAX_ANSWER_BYTES` or
   *   `ANSWER_TEXT_LIMITS`, before or after redaction.
   */
  async result(
    value: unknown,
    call: CallInProgress & { readonly run: AnswerRun },
    runtimeId: string,
  ): Promise<BackendResult> {
    const { run } = call;
    await run.turn("result-count");
    const answer = JSON.stringify(value) ?? "null";
    if (measureAnswer(answer, call.owner) > FREE_ANSWER_BYTES) {
      run.markHeavy();
    }
    countAnswer(answer, call.owner);
    await run.turn("backend-redaction");
    const redacted = redactValue(value, "content");
    await run.turn("result");
    const text = JSON.stringify(redacted) ?? "null";
    if (measureAnswer(text, call.owner) <= call.limitBytes) {
      return { data: redacted, meta: meta(call, false, runtimeId) };
    }
    const { head } = splitAtByteLimit(text, call.limitBytes);
    return { data: head, meta: meta(call, true, runtimeId) };
  }
}

/** Builds a result's meta. */
function meta(call: CallInProgress, truncated: boolean, runtimeId: string): BackendResultMeta {
  return {
    target: call.owner.target,
    operation: call.owner.operation,
    backend: "native",
    durationMs: Math.round(performance.now() - call.startedAt),
    truncated,
    runtimeId,
  };
}
