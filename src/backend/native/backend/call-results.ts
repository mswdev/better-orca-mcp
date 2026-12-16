import { redactValue } from "../../../redaction.js";
import { countAnswer, measureAnswer } from "../../_shared/answer-limits.js";
import { FREE_ANSWER_BYTES } from "../../_shared/answer-slots.js";
import type { AnswerRun } from "../../_shared/answer-turns.js";
import { callError } from "../../_shared/error-shaping.js";
import type { OutputPage, OutputPageStore, PageOwner } from "../../_shared/output-pages.js";
import type { BackendResult, BackendResultMeta } from "../../backend.js";

/** One call in progress, for building its result. */
export interface CallInProgress {
  readonly owner: PageOwner;
  readonly limitBytes: number;
  readonly startedAt: number;
}

/**
 * Builds the native backend's results: Orca's result redacted at the content level (ids and
 * cursors survive, secrets do not), whole when it fits the output limit, else cut into pages
 * kept in the shared page store, exactly as the CLI backend pages.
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
   * @param pages - Where remainders of long results wait to be read.
   */
  constructor(private readonly pages: OutputPageStore) {}

  /**
   * The result of a call that Orca answered.
   *
   * @param value - Orca's `result`.
   * @param call - The call.
   * @param runtimeId - The answering runtime's id.
   * @returns The whole redacted result, or its first page.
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
      return { data: redacted, meta: meta(call, { truncated: false }, runtimeId) };
    }
    return pageResult(this.pages.firstPage(text, call.limitBytes, call.owner), call, runtimeId);
  }

  /**
   * The next page of an earlier result; never contacts Orca.
   *
   * @param cursor - The cursor from the previous page.
   * @param call - The call.
   * @returns The page.
   * @throws OrcaBackendError `invalid_arguments` when the cursor is unknown, expired or another
   *   call's.
   */
  storedPage(cursor: string, call: CallInProgress): BackendResult {
    const page = this.pages.nextPage(cursor, call.limitBytes, call.owner);
    if (page === undefined) {
      throw callError(call.owner, "invalid_arguments", "The cursor is unknown or has expired.");
    }
    return pageResult(page, call, undefined);
  }
}

/** One page of a long result, with the cursor to the next page when kept. */
function pageResult(
  page: OutputPage,
  call: CallInProgress,
  runtimeId: string | undefined,
): BackendResult {
  const paging = {
    truncated: page.truncated,
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  };
  return { data: page.text, meta: meta(call, paging, runtimeId) };
}

/** Builds a result's meta. */
function meta(
  call: CallInProgress,
  paging: Pick<BackendResultMeta, "truncated" | "nextCursor">,
  runtimeId: string | undefined,
): BackendResultMeta {
  return {
    target: call.owner.target,
    operation: call.owner.operation,
    backend: "native",
    durationMs: Math.round(performance.now() - call.startedAt),
    ...paging,
    ...(runtimeId === undefined ? {} : { runtimeId }),
  };
}
