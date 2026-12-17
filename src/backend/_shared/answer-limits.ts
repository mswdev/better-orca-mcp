import type { OperationAddress } from "../../catalog/operation.js";
import type { TargetName } from "../../fleet/target.js";
import { OrcaBackendError } from "../errors.js";
import { findJsonTextExcess, type JsonTextLimits } from "./json-text-count.js";

/**
 * What one Orca answer may cost this server to read: how many values it may hold, how deep it may
 * nest, and the sentence a client gets when an answer is refused. Both backends share them.
 */

/**
 * The most UTF-8 bytes of one answer either backend reads: the CLI's printed envelope, or a native
 * answer's result as JSON. Every later copy of an answer is a multiple of its length: on the way
 * to `orca_run_read`'s result one answer is held about ten times over, and a single character
 * outside Latin-1 doubles every copy, so a 64 MiB answer did not fit a 1 GiB container. The
 * redactor's share alone, for one string dense in what it removes, reaches about 300 MiB of
 * resident memory at 16 MiB. It equals the largest configurable output limit and the longest
 * staged answer the native backend reads (16 Mi characters). Orca keeps the content of an answer
 * to a paired runtime's caller within about 4 MiB (`REMOTE_RPC_MAX_CONTENT_BYTES`,
 * `src/shared/remote-runtime/rpc/remote-rpc-content-budget.ts:19-20` at the pinned commit) and
 * pages its long listings.
 */
export const MAX_ANSWER_BYTES = 16 * 1024 * 1024;

/**
 * The structural tokens, line breaks and nesting an answer may hold (see `findJsonTextExcess`).
 *
 * Orca's own clients refuse a paired runtime's answer over 256 Ki structural tokens or 64 levels
 * (`REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`,
 * `src/shared/remote-runtime/requests/remote-runtime-request-frames.ts:13-16` at the pinned
 * commit), so the CLI never prints a paired runtime's answer with more. Orca pages its long
 * answers far inside that: 5,000 directory entries a page, 200 history entries, 200 worktrees.
 * The largest honest answer by line breaks is a diff, at most 120,000 rendered lines a side
 * (`MAX_RENDERED_DIFF_LINES_PER_SIDE`, `src/shared/source-control/diff/large-diff-render-limit.ts:1`).
 *
 * The budget, 512 Ki tokens and line breaks together, is twice Orca's token limit and twice a
 * diff's line breaks (both sides), for the envelope, for a command that joins several answers and
 * for `local`, whose answers Orca does not count. Its cost is set by the redactor, which takes
 * about two microseconds and a few hundred bytes for each row, and reads every answer twice (in
 * the backend and again in the policy gate): at 1 Mi rows of 16 characters a call took over four
 * seconds. At this budget the costliest answer takes about two.
 */
export const ANSWER_TEXT_LIMITS: JsonTextLimits = {
  maxTokens: 512 * 1024,
  maxDepth: 128,
  maxTokensWithLineBreaks: 512 * 1024,
};

/**
 * The limits Orca's own clients apply to a paired runtime's answer: 256 Ki structural tokens and
 * 64 levels (`REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`,
 * `src/shared/remote-runtime/requests/remote-runtime-request-frames.ts:13-16` at the pinned
 * commit), with this server's line breaks. The native backend counts a staged answer with them
 * before it parses it, in place of Orca's own count, so an answer over them is refused as too
 * large, with this server's sentence.
 */
export const PAIRED_ANSWER_TEXT_LIMITS: JsonTextLimits = {
  maxTokens: 256 * 1024,
  maxDepth: 64,
  maxTokensWithLineBreaks: ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks,
};

/**
 * Orca's code for a reply a client will not read (`RUNTIME_RPC_REPLY_TOO_LARGE_CODE`,
 * `src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts:11` at the pinned commit). This
 * server gives it as `orcaCode` to every answer it refuses for its size.
 */
export const REPLY_TOO_LARGE_CODE = "reply_too_large";

/**
 * This server's words for an answer it refused for its size: too long, too many values, or nested
 * too deep. Orca has finished the call by the time it answers, so a call that changes something
 * has taken effect.
 */
export const ANSWER_TOO_LARGE_MESSAGE =
  "Orca ran the call, but its answer is larger than this server reads. Ask for less: a " +
  "narrower path, a limit or a page. If the call changes something, it has taken effect: " +
  "check before you retry it.";

/**
 * This server's words for a call cancelled after Orca answered it, before its answer was read: by
 * then Orca has finished the call, so a call that changes something has taken effect.
 */
export const ANSWER_CANCELLED_MESSAGE =
  "Orca ran the call, but the call was cancelled before its answer was read. If the call " +
  "changes something, it has taken effect: check before you retry it.";

/** The call an answer belongs to. */
export interface AnsweredCall {
  readonly target?: TargetName;
  readonly operation: OperationAddress;
}

/**
 * This server's words for an answer it dropped because its budget for answer text was full
 * (`AnswerBudget`). Orca has finished the call by the time it answers, so a call that changes
 * something has taken effect; nothing says the answer was too large to read at another time. The
 * error is never retryable, so that a client's automatic retry in a flood does not make the
 * target do the work again: the words tell a reader how to get the answer instead.
 */
export const ANSWER_MEMORY_FULL_MESSAGE =
  "Orca ran the call, but this server dropped its answer: its memory for answers was full. If " +
  "the call changes something, it has taken effect: check before you retry it. To read the " +
  "answer, ask again when the server is less busy, or ask for less (a limit, a narrower path).";

/**
 * The error for an answer dropped because the server's budget for answer text was full:
 * `internal` (the call may have taken effect, never retryable), Orca's `reply_too_large` code, and
 * {@link ANSWER_MEMORY_FULL_MESSAGE}. It never says the call was not started. Nothing of the
 * answer is in it.
 *
 * @param call - The call whose answer was dropped.
 * @returns The error.
 */
export function answerMemoryFullError(call: AnsweredCall): OrcaBackendError {
  return new OrcaBackendError({
    code: "internal",
    message: ANSWER_MEMORY_FULL_MESSAGE,
    target: call.target,
    operation: call.operation,
    orcaCode: REPLY_TOO_LARGE_CODE,
  });
}

/**
 * The error for an answer refused for its size: `internal` (the call may have taken effect),
 * Orca's `reply_too_large` code, and {@link ANSWER_TOO_LARGE_MESSAGE}. Nothing of the answer is in
 * it.
 *
 * @param call - The call whose answer was refused.
 * @returns The error.
 */
export function answerTooLargeError(call: AnsweredCall): OrcaBackendError {
  return new OrcaBackendError({
    code: "internal",
    message: ANSWER_TOO_LARGE_MESSAGE,
    target: call.target,
    operation: call.operation,
    orcaCode: REPLY_TOO_LARGE_CODE,
  });
}

/**
 * The error for a call cancelled after Orca answered it, while its answer waited for a turn:
 * `cancelled`, which is not retryable, with {@link ANSWER_CANCELLED_MESSAGE}. Nothing of the answer
 * is in it. Its class, not its words, tells it apart ({@link isAnswerCancelledError}).
 */
export class AnswerCancelledError extends OrcaBackendError {
  /**
   * @param call - The call whose answer was dropped.
   */
  constructor(call: AnsweredCall) {
    super({
      code: "cancelled",
      message: ANSWER_CANCELLED_MESSAGE,
      target: call.target,
      operation: call.operation,
    });
    this.name = "AnswerCancelledError";
  }
}

/**
 * The error for a call cancelled after Orca answered it.
 *
 * @param call - The call whose answer was dropped.
 * @returns An {@link AnswerCancelledError}.
 */
export function answerCancelledError(call: AnsweredCall): AnswerCancelledError {
  return new AnswerCancelledError(call);
}

/**
 * Whether an error is an {@link AnswerCancelledError}: a call cancelled after Orca answered it.
 *
 * @param error - Anything thrown.
 * @returns True for that error, which a backend passes on as it is.
 */
export function isAnswerCancelledError(error: unknown): error is AnswerCancelledError {
  return error instanceof AnswerCancelledError;
}

/**
 * Measures a result's JSON in UTF-8 and refuses one over {@link MAX_ANSWER_BYTES}. Both backends
 * measure a result after redacting it: redaction can lengthen text (a short link becomes a longer
 * marker), and a native answer is counted in characters, which can be three times as long in
 * UTF-8.
 *
 * @param text - The redacted result as JSON.
 * @param call - The call it answers.
 * @returns Its length in UTF-8 bytes.
 * @throws OrcaBackendError ({@link answerTooLargeError}) when it is over the limit.
 */
export function measureAnswer(text: string, call: AnsweredCall): number {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > MAX_ANSWER_BYTES) {
    throw answerTooLargeError(call);
  }
  return bytes;
}

/**
 * Refuses an answer's JSON text that holds more tokens or line breaks, or nests deeper, than
 * {@link ANSWER_TEXT_LIMITS} allow, before anything costly is done with it.
 *
 * @param text - The answer as JSON text.
 * @param call - The call it answers.
 * @throws OrcaBackendError ({@link answerTooLargeError}) when it is over the limits.
 */
export function countAnswer(text: string, call: AnsweredCall): void {
  if (findJsonTextExcess(text, ANSWER_TEXT_LIMITS) !== undefined) {
    throw answerTooLargeError(call);
  }
}
