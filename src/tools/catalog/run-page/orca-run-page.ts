/**
 * `orca_run_page`: the next page of a long answer from `orca_run_read` or `orca_run_write`.
 *
 * A tool of its own rather than a cursor input on the run tools: a read of a page runs nothing,
 * so it can say so in its annotations (read-only, not destructive) and in its schema (no
 * arguments for a command), and nothing in a call to it can run or re-run a command or ask for a
 * confirmation. A cursor input on `orca_run_write` would carry that tool's destructive hint and
 * its arguments to every page read.
 */
import { z } from "zod";
import { formatOperationAddress } from "../../../catalog/operation.js";
import { fromBackendError } from "../../../policy/access/gated-call.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../../policy/access/untrusted-text.js";
import { CURSOR_LENGTH, type RemainderWindow } from "../../../policy/answer-pages.js";
import type { PagedCall, PageReadResult } from "../../../policy/gate.js";
import { defineTool, type ToolCall } from "../../_shared/define-tool.js";
import { ToolError, toolErrorFromRefusal } from "../../_shared/tool-error.js";
import { measureResult } from "../../_shared/tool-result.js";
import { parseOperationInput, RunInputSchema } from "../run-command.js";
import {
  fittedPageLength,
  pageOutput,
  type RunEnvelope,
  type RunOutput,
  RunOutputSchema,
} from "../run-output.js";

/** The tool's name. */
export const ORCA_RUN_PAGE_TOOL_NAME = "orca_run_page";

/** The error for a cursor this client has no page under: the same for every reason. */
export const UNKNOWN_CURSOR_MESSAGE = "The cursor is unknown or has expired.";

/** A cursor as this server makes them: lowercase hex of a fixed length. */
const CURSOR_PATTERN = new RegExp(`^[0-9a-f]{${CURSOR_LENGTH}}$`);

/** The arguments: what the call's output named, and the cursor. */
const PageInputSchema = z.strictObject({
  target: RunInputSchema.shape.target.describe(
    "The target the call ran on, as the call's output names it.",
  ),
  operation: RunInputSchema.shape.operation.describe(
    "The command or method, as the call's output names it.",
  ),
  cursor: z
    .string()
    .regex(CURSOR_PATTERN, { message: "Not a cursor this server gave." })
    .describe("The nextCursor from the call's output, or from the previous page."),
});

/** The arguments of `orca_run_page`. */
type PageInput = z.infer<typeof PageInputSchema>;

const DESCRIPTION = [
  "Read the next page of a long answer from orca_run_read or orca_run_write.",
  "When an answer is longer than one output, the call returns its first page, `truncated`, and a `nextCursor`; pass that cursor here with the same target and operation for the next page, and the page's own `nextCursor` for the one after.",
  "This runs nothing in Orca and asks no one for a confirmation: it shows more of an answer the server already received, with secrets removed, and the server's policy is checked again for every page.",
  "A cursor works once and only for the client that made the call, and an answer's cursors expire ten minutes after the call.",
  "A page is under `untrusted` as text: a slice of the answer's JSON text, ending in a marker while more follows. Join the pages in order, without the markers, for the whole JSON text.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/** `orca_run_page`: see the module comment. */
export const ORCA_RUN_PAGE_TOOL = defineTool<PageInput, RunOutput>({
  name: ORCA_RUN_PAGE_TOOL_NAME,
  title: "Read the next page of an Orca answer",
  description: DESCRIPTION,
  input: PageInputSchema,
  output: RunOutputSchema,
  // Reads what the server kept, and only this client's: no command runs, nothing outside changes.
  // Not idempotent: a cursor is used up by its read.
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  handle: readNextPage,
});

/** Reads the page through the gate and shows it, or throws the error for the result. */
async function readNextPage(call: ToolCall<PageInput>): Promise<RunOutput> {
  const { input, caller } = call;
  const operation = parseOperationInput(input.operation);
  const limitBytes = call.dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES;
  const result = await caller.gate.readPage({
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: input.target,
    operation,
    cursor: input.cursor,
    limitBytes,
    fitPage: (window, paged) => fittedLength(window, envelopeOf(paged), limitBytes),
    signal: caller.signal,
  });
  if (result.status !== "read") {
    throw pageReadError(result);
  }
  return pageOutput(envelopeOf(result.page), result.page);
}

/**
 * How much of a window one page shows: all of it, unmarked, when it is the rest of the answer
 * and fits; else the longest start that fits with the marker and a cursor.
 */
function fittedLength(window: RemainderWindow, envelope: RunEnvelope, limitBytes: number): number {
  const whole = pageOutput(envelope, { text: window.text, hasMore: false });
  if (window.isRest && measureResult(whole) <= limitBytes) {
    return window.text.length;
  }
  return fittedPageLength(envelope, window.text, limitBytes);
}

/** Everything in a page's output but the page. */
function envelopeOf(paged: PagedCall): RunEnvelope {
  return {
    target: paged.target,
    operation: formatOperationAddress(paged.operation),
    operationClass: paged.operationClass ?? null,
    confirmedByHuman: paged.confirmedByHuman,
    backend: paged.backend,
  };
}

/**
 * The tool error for a read that returned no page: the same error for every unknown cursor, and
 * the gate's usual error for a refusal or a failure. None of them holds the cursor.
 */
function pageReadError(result: Exclude<PageReadResult, { readonly status: "read" }>): ToolError {
  if (result.status === "unknown") {
    const message = UNKNOWN_CURSOR_MESSAGE;
    return new ToolError({ code: "invalid_arguments", message, retryable: false });
  }
  const where = { target: result.call.target, operation: result.call.operation };
  if (result.status === "denied") {
    const { reason, message } = result.decision;
    return toolErrorFromRefusal({ status: "denied", ...where, reason, message });
  }
  return toolErrorFromRefusal({
    status: "failed",
    ...where,
    failure: fromBackendError(result.error),
  });
}
