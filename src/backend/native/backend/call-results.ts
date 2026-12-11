import { redactValue } from "../../../redaction.js";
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
   */
  result(value: unknown, call: CallInProgress, runtimeId: string): BackendResult {
    const redacted = redactValue(value, "content");
    const text = JSON.stringify(redacted) ?? "null";
    if (Buffer.byteLength(text, "utf8") <= call.limitBytes) {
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
