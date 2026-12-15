/**
 * Turns a call the script made into a request to the {@link SandboxHost}, and the host's answer
 * into what the script gets. The arguments are checked here, on the server, before the host is
 * called; the answer is checked too, so a host that throws or answers anything else gives the
 * script fixed words, never a host error.
 */
import { z } from "zod";
import { toErrorText } from "../../policy/access/untrusted-text.js";
import type {
  DescribeRequest,
  HostAnswer,
  HostCallContext,
  RunRequest,
  SandboxHost,
  SandboxHostFunction,
  SearchRequest,
} from "../host.js";
import {
  type JsonObject,
  type JsonProblem,
  type JsonValue,
  readJsonText,
  writeJsonText,
} from "../json-data.js";
import type { SandboxLimits } from "../limits.js";
import type { GuestCallMessage } from "../protocol.js";
import type { CallEnd, CallRequestEntry, HostCallError } from "./call-ledger.js";

/** One call, with arguments of the right shape. */
export type HostCallRequest =
  | { readonly function: "targets" }
  | { readonly function: "search"; readonly request: SearchRequest }
  | { readonly function: "describe"; readonly request: DescribeRequest }
  | { readonly function: "run"; readonly request: RunRequest };

/** The answer a host that broke its contract is reported as. */
const BROKEN_HOST_ANSWER: HostAnswer = {
  status: "failed",
  code: "internal",
  message: "The server could not complete this call.",
};

/** A short code: lower case words joined by underscores. */
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** The longest note a host may add: a handful of short facts. */
const MAX_NOTE_ENTRIES = 16;
const MAX_NOTE_TEXT_LENGTH = 256;

const NoteSchema = z
  .record(
    z.string().max(MAX_NOTE_TEXT_LENGTH),
    z.union([z.string().max(MAX_NOTE_TEXT_LENGTH), z.number(), z.boolean()]),
  )
  .refine((note) => Object.keys(note).length <= MAX_NOTE_ENTRIES);

const AnswerSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("succeeded"), value: z.unknown(), note: NoteSchema.optional() }),
  z.object({
    status: z.enum(["refused", "failed"]),
    code: z.string().regex(CODE_PATTERN),
    message: z.string(),
    untrusted: z.object({ message: z.string() }).optional(),
    note: NoteSchema.optional(),
  }),
]);

/**
 * Checks the shape of a call's arguments: `targets()`, `search(query, options?)`,
 * `describe(operation)` and `run(target, operation, args?)`. A trailing `null` counts as absent,
 * because JSON writes an `undefined` argument as `null`.
 *
 * @param hostFunction - The function the script called.
 * @param args - Its arguments, as data.
 * @returns The request, or `undefined` when the arguments do not fit.
 */
export function toHostCallRequest(
  hostFunction: SandboxHostFunction,
  args: readonly JsonValue[],
): HostCallRequest | undefined {
  const present = withoutTrailingNulls(args);
  const [first, second, third] = present;
  switch (hostFunction) {
    case "targets":
      return present.length === 0 ? { function: "targets" } : undefined;
    case "search":
      return toSearch(present.length, first, second);
    case "describe":
      return present.length === 1 && typeof first === "string"
        ? { function: "describe", request: { operation: first } }
        : undefined;
    case "run":
      return toRun(present.length, [first, second, third]);
  }
}

/**
 * Calls the host and checks its answer. Never rejects.
 *
 * @param host - The host.
 * @param call - The checked call.
 * @param context - The signal and the time left.
 * @returns The host's answer, with its message and the target's own explanation redacted and
 *   bounded apart from each other (`toErrorText`), or a fixed `internal` failure when the host
 *   threw or answered anything else.
 */
export async function callHost(
  host: SandboxHost,
  call: HostCallRequest,
  context: HostCallContext,
): Promise<HostAnswer> {
  let answer: unknown;
  try {
    answer = await askHost(host, call, context);
  } catch {
    return BROKEN_HOST_ANSWER;
  }
  const parsed = AnswerSchema.safeParse(answer);
  if (!parsed.success) {
    return BROKEN_HOST_ANSWER;
  }
  const checked = parsed.data as HostAnswer;
  return checked.status === "succeeded"
    ? checked
    : { ...checked, ...toErrorText(checked.message, checked.untrusted?.message) };
}

/** Calls the one host method the call names. */
function askHost(
  host: SandboxHost,
  call: HostCallRequest,
  context: HostCallContext,
): Promise<HostAnswer> {
  switch (call.function) {
    case "targets":
      return host.targets(context);
    case "search":
      return host.search(call.request, context);
    case "describe":
      return host.describe(call.request, context);
    case "run":
      return host.run(call.request, context);
  }
}

/** `search(query, options?)`, where options is an object. */
function toSearch(
  count: number,
  query: JsonValue | undefined,
  options: JsonValue | undefined,
): HostCallRequest | undefined {
  if (count < 1 || count > 2 || typeof query !== "string") {
    return undefined;
  }
  if (options === undefined) {
    return { function: "search", request: { query } };
  }
  return isJsonObject(options) ? { function: "search", request: { query, options } } : undefined;
}

/** `run(target, operation, args?)`, where args is any data. */
function toRun(
  count: number,
  [target, operation, args]: readonly (JsonValue | undefined)[],
): HostCallRequest | undefined {
  if (count < 2 || count > 3 || typeof target !== "string" || typeof operation !== "string") {
    return undefined;
  }
  const request: RunRequest =
    args === undefined ? { target, operation } : { target, operation, args };
  return { function: "run", request };
}

/** The arguments without the `null`s at their end. */
function withoutTrailingNulls(args: readonly JsonValue[]): readonly JsonValue[] {
  let end = args.length;
  while (end > 0 && args[end - 1] === null) {
    end -= 1;
  }
  return args.slice(0, end);
}

/** Whether a value is a JSON object (not an array, not null). */
function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A call the script made, read under the run's limits: `entry` is the call as the record shows
 * it, with the checked `request`, or the `refusal` that keeps it from the host.
 */
export type GuestCall =
  | { readonly entry: CallRequestEntry; readonly request: HostCallRequest }
  | { readonly entry: CallRequestEntry; readonly refusal: HostCallError };

/** Why the arguments of a call could not be read, as the script and the record see it. */
const ARGUMENT_REFUSALS: Readonly<Record<JsonProblem, HostCallError>> = {
  too_large: {
    code: "arguments_too_large",
    message: "The arguments are larger than the sandbox allows.",
  },
  too_deep: {
    code: "invalid_arguments",
    message: "The arguments nest deeper than the sandbox allows.",
  },
  not_data: { code: "invalid_arguments", message: "The arguments are not JSON data." },
};

/** The refusal of arguments that are data but not of the function's shape. */
const WRONG_SHAPE: HostCallError = {
  code: "invalid_arguments",
  message: "The arguments do not match the function: see the sandbox's documentation.",
};

/** Why a value the host gave could not be handed to the script. */
const VALUE_ERRORS: Readonly<Record<JsonProblem, HostCallError>> = {
  too_large: { code: "value_too_large", message: "The answer is larger than the sandbox allows." },
  too_deep: { code: "value_too_deep", message: "The answer nests deeper than the sandbox allows." },
  not_data: { code: "internal", message: "The server could not complete this call." },
};

/**
 * Reads a call's arguments as data and checks their shape. The arguments are one JSON array; each
 * argument may nest as deep as any other value.
 *
 * @param message - The call, as the worker sent it.
 * @param limits - The run's limits.
 * @returns The call, with its request or why it is refused.
 */
export function readGuestCall(message: GuestCallMessage, limits: SandboxLimits): GuestCall {
  const entry = { sequence: message.sequence, function: message.function };
  if (message.arguments === undefined) {
    return { entry, refusal: ARGUMENT_REFUSALS[message.problem ?? "not_data"] };
  }
  const bounds = { maxBytes: limits.argumentBytes, maxDepth: limits.valueDepth + 1 };
  const read = readJsonText(message.arguments, bounds);
  if (!read.ok) {
    return { entry, refusal: ARGUMENT_REFUSALS[read.problem] };
  }
  if (!Array.isArray(read.value)) {
    return { entry, refusal: ARGUMENT_REFUSALS.not_data };
  }
  const args: readonly JsonValue[] = read.value;
  const request = toHostCallRequest(message.function, args);
  const withArguments = { ...entry, arguments: args };
  return request === undefined
    ? { entry: withArguments, refusal: WRONG_SHAPE }
    : { entry: withArguments, request };
}

/** What the record and the script get from one answer. */
export interface AnswerDelivery {
  readonly end: CallEnd;
  /** The answer for the worker, without its sequence. */
  readonly reply: AnswerReply;
}

/** An answer message without its kind and sequence. */
export type AnswerReply =
  | { readonly ok: true; readonly value: string }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly untrusted?: { readonly message: string };
    };

/**
 * Turns the host's answer into the record's end of the call and the reply for the script. A value
 * is written as JSON under the host value bounds; a value too large or too deep reaches the script
 * as an error, while the record still shows that the host finished.
 *
 * @param answer - The checked answer.
 * @param limits - The run's limits.
 * @returns The record's end and the reply.
 */
export function deliverAnswer(answer: HostAnswer, limits: SandboxLimits): AnswerDelivery {
  const note = answer.note === undefined ? {} : { note: answer.note };
  if (answer.status !== "succeeded") {
    const { code, message, untrusted } = answer;
    const error = { code, message, ...(untrusted === undefined ? {} : { untrusted }) };
    return { end: { status: answer.status, error, ...note }, reply: { ok: false, ...error } };
  }
  const bounds = { maxBytes: limits.hostValueBytes, maxDepth: limits.valueDepth };
  const written = writeJsonText(answer.value, bounds);
  if (written.ok) {
    return { end: { status: "succeeded", ...note }, reply: { ok: true, value: written.text } };
  }
  const error = VALUE_ERRORS[written.problem];
  return { end: { status: "succeeded", error, ...note }, reply: { ok: false, ...error } };
}
