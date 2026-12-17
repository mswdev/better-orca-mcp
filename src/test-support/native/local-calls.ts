/**
 * TEST SUPPORT ONLY: one call to a {@link ScriptedLocalRuntime}, through this server's local
 * reader or through Orca's vendored `sendRequest`, and how it ended in terms both share.
 */
import { AnswerBudget } from "../../backend/_shared/answer-budget.js";
import { AnswerSlots } from "../../backend/_shared/answer-slots.js";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import {
  type LocalDeadline,
  type LocalSocketOptions,
  sendLocalRequest,
} from "../../backend/native/backend/local-socket-request.js";
import { ReplyTooLargeError } from "../../backend/native/native-errors.js";
import { RuntimeClientError } from "../../backend/native/orca-client.js";
import { sendRequest as vendoredSendRequest } from "../../backend/native/vendored/orca-client.js";
import type { ScriptedLocalRuntime } from "./scripted-local-runtime.js";

/** The method every scripted call names. */
export const SCRIPTED_METHOD = "files.listAll";
/** A timeout long enough that only a script that stays silent reaches it. */
export const SCRIPTED_TIMEOUT_MS = 2_000;

/** What one call sends, and how the reader is set up. */
export interface LocalCall {
  readonly params?: unknown;
  /** The request's timeout; {@link SCRIPTED_TIMEOUT_MS} when left out. */
  readonly timeoutMs?: number;
  /** The metadata to send with; the runtime's own when left out. */
  readonly metadata?: (runtime: ScriptedLocalRuntime) => Record<string, unknown>;
  /** The reader's options; a fresh set of slots when left out. */
  readonly options?: Partial<LocalSocketOptions>;
  /** Cancels the call; never, when left out. */
  readonly signal?: AbortSignal;
}

/** An error as both clients can give it. */
export interface EndingError {
  readonly code: string;
  readonly message: string;
  readonly data: unknown;
}

/** How a call ended: the reply with its request id hidden, or the error. */
export type Ending = { readonly reply: unknown } | { readonly error: EndingError };

/**
 * A deadline that does not abort by itself, so the exchange's own timer decides, as Orca's does.
 *
 * @param ms - What {@link LocalDeadline.remainingMs} answers.
 * @param signal - Cancels the call.
 * @returns The deadline.
 */
export function deadlineOf(ms: number, signal = new AbortController().signal): LocalDeadline {
  return { remainingMs: () => ms, signal, answerFailed: (error) => error };
}

/**
 * Runs one call with this server's reader. A call given no run gets one of a queue of its own,
 * closed once the call ends, so the call's slots are free again when it returns.
 */
export async function ourCall(
  runtime: ScriptedLocalRuntime,
  call: LocalCall = {},
): Promise<unknown> {
  const metadata = call.metadata?.(runtime) ?? runtime.metadata();
  const deadline = deadlineOf(call.timeoutMs ?? SCRIPTED_TIMEOUT_MS, call.signal);
  const run = call.options?.run ?? new AnswerTurns().open();
  const isOwnRun = run !== call.options?.run;
  const account = call.options?.account ?? new AnswerBudget().accountFor(run, "local");
  const options = { slots: new AnswerSlots(), target: "local", ...call.options, run, account };
  const request = { metadata, method: SCRIPTED_METHOD, params: call.params };
  try {
    return await sendLocalRequest(request, deadline, options);
  } finally {
    if (isOwnRun) {
      run.close();
    }
  }
}

/** Runs one call with Orca's vendored `sendRequest`, the reference. */
export function orcaCall(runtime: ScriptedLocalRuntime, call: LocalCall = {}): Promise<unknown> {
  const metadata = call.metadata?.(runtime) ?? runtime.metadata();
  const timeoutMs = call.timeoutMs ?? SCRIPTED_TIMEOUT_MS;
  return vendoredSendRequest(metadata, SCRIPTED_METHOD, call.params, timeoutMs);
}

/** How a call ended. */
export async function endingOf(call: Promise<unknown>): Promise<Ending> {
  try {
    const reply = (await call) as Record<string, unknown>;
    return { reply: { ...reply, id: "<request id>" } };
  } catch (error) {
    return { error: endingErrorOf(error) };
  }
}

/** An Orca error's code, words and data; this server's refusal; or any other error's name. */
export function endingErrorOf(error: unknown): EndingError {
  if (error instanceof RuntimeClientError) {
    return { code: error.code, message: error.message, data: error.data };
  }
  if (error instanceof ReplyTooLargeError) {
    return { code: "reply_too_large", message: error.message, data: undefined };
  }
  const name = error instanceof Error ? error.name : typeof error;
  return { code: name, message: String(error), data: undefined };
}
