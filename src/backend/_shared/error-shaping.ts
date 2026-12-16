import type { OperationAddress } from "../../catalog/operation.js";
import type { TargetName } from "../../fleet/target.js";
import { redactText, redactValue } from "../../redaction.js";
import { OrcaBackendError, type OrcaBackendErrorCode, type ReadonlyJsonValue } from "../errors.js";

/** Which call an error belongs to; copied into every error the CLI backend throws. */
export interface CallContext {
  /** The target, when the call has one (machine-scoped commands may not). */
  readonly target?: TargetName;
  /** The operation that ran. */
  readonly operation: OperationAddress;
}

/** Largest serialized size of Orca's error `data` kept whole in `orcaData`. */
export const MAX_ORCA_DATA_BYTES = 4096;
/** Longest Orca error message passed on; longer ones are cut. */
export const MAX_ORCA_MESSAGE_LENGTH = 1000;

/**
 * The longest serialized Orca error data that is redacted whole. Only {@link MAX_ORCA_DATA_BYTES}
 * of it are passed on, and redacting much longer data holds the event loop for about a second and
 * a redacted copy of it: 16 MiB of web addresses with a token took 0.9 s and 205 MB of heap.
 * Longer data keeps only its retry-safety keys, which are cut out before anything is redacted.
 */
export const MAX_REDACTED_ORCA_DATA_LENGTH = 64 * 1024;

/**
 * What an Orca error code may look like to be passed on: a lower-case word of letters, digits and
 * underscores, at most 48 characters. A runtime may answer any string as its code (`code:
 * z.string()` in `src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts` at the pinned commit), so
 * free text there would reach a client outside `untrusted`. Every code Orca's own runtime and CLI
 * answer with at the pinned commit has this form.
 */
export const ORCA_CODE_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

/**
 * Keys of Orca's error `data` kept when the whole of it is too large: the ones a caller needs to
 * retry safely. Orca reference (pinned commit): `attachMutationRecovery`, `hasNoEffects` and
 * `isRequestUnsent` in `src/cli/runtime/connection/client-error-recovery.ts`.
 */
const RETRY_SAFETY_KEYS = ["effectsApplied", "requestSent", "orchestrationRequestId"] as const;

/**
 * The longest string a retry-safety key keeps. Their values are booleans and request ids, and
 * Orca's own request ids are UUIDs of 36 characters (`randomUUID()` in
 * `src/cli/runtime/client.ts:107` at the pinned commit). A longer string is left out before it is
 * redacted, not cut: part of a secret would no longer look like one to the redactor.
 */
export const MAX_RETRY_SAFETY_STRING_LENGTH = 256;

/**
 * Keys of Orca's error `data` that are always dropped. `knownEnvironments` lists this machine's
 * other pairings (`src/cli/hosts/execution-host-flag.ts:104,306`), which a caller limited to some
 * targets must not learn; `nextSteps` are Orca CLI command lines with selection flags that an MCP
 * client cannot use.
 */
const DROPPED_DATA_KEYS: ReadonlySet<string> = new Set(["knownEnvironments", "nextSteps"]);

/**
 * Builds an error for a call, filling in its target and operation.
 *
 * @param context - The call.
 * @param code - The error code.
 * @param message - A client-safe message; the code's default when omitted.
 * @returns The error.
 */
export function callError(
  context: CallContext,
  code: OrcaBackendErrorCode,
  message?: string,
): OrcaBackendError {
  return new OrcaBackendError({
    code,
    target: context.target,
    operation: context.operation,
    ...(message === undefined ? {} : { message }),
  });
}

/**
 * The error for a call this server never started: `timeout` when no slot came before its time
 * ran out, `cancelled` when its caller cancelled it while it waited. Either way nothing reached
 * the target, and the error says so in this server's own flag (`serverNeverStarted`), which
 * nothing Orca sends can set, and in Orca's own form (`requestSent: false`).
 *
 * @param context - The call.
 * @param code - `timeout` or `cancelled`.
 * @param message - This server's words, saying the call did not run.
 * @returns The error.
 */
export function neverStartedError(
  context: CallContext,
  code: "timeout" | "cancelled",
  message: string,
): OrcaBackendError {
  return new OrcaBackendError({
    code,
    message,
    target: context.target,
    operation: context.operation,
    orcaData: { effectsApplied: false, requestSent: false },
    serverNeverStarted: true,
  });
}

/**
 * Orca's message, redacted at the strict level and cut to {@link MAX_ORCA_MESSAGE_LENGTH}. It is
 * still the target's words: it belongs in an error's `orcaMessage`, never its `message`.
 *
 * @param message - Orca's message.
 * @returns The redacted message, or `undefined` when Orca gave none.
 */
export function clientSafeMessage(message: string | undefined): string | undefined {
  if (message === undefined || message.trim() === "") {
    return undefined;
  }
  return redactText(message).slice(0, MAX_ORCA_MESSAGE_LENGTH);
}

/**
 * Orca's error code, when it is a plain code ({@link ORCA_CODE_PATTERN}).
 *
 * @param code - The code Orca answered with, if any.
 * @returns The code, or `undefined` when there is none or it is not a plain code.
 * @example boundedOrcaCode("worktree_not_found") // "worktree_not_found"
 */
export function boundedOrcaCode(code: string | undefined): string | undefined {
  return code !== undefined && ORCA_CODE_PATTERN.test(code) ? code : undefined;
}

/**
 * Orca's error data, redacted at the content level, without {@link DROPPED_DATA_KEYS}, and cut
 * to the retry-safety keys when its serialized size is over {@link MAX_ORCA_DATA_BYTES}. Data
 * longer than {@link MAX_REDACTED_ORCA_DATA_LENGTH} is cut to those keys before it is redacted.
 *
 * @param data - Orca's error data.
 * @returns The bounded data, or `undefined` when there was none.
 */
export function boundedOrcaData(data: unknown): ReadonlyJsonValue | undefined {
  if (data === undefined) {
    return undefined;
  }
  if (JSON.stringify(data).length > MAX_REDACTED_ORCA_DATA_LENGTH) {
    return redactValue(
      retrySafetySubset(data as ReadonlyJsonValue),
      "content",
    ) as ReadonlyJsonValue;
  }
  const redacted = withoutDroppedKeys(redactValue(data, "content") as ReadonlyJsonValue);
  if (Buffer.byteLength(JSON.stringify(redacted)) <= MAX_ORCA_DATA_BYTES) {
    return redacted;
  }
  return retrySafetySubset(redacted);
}

/** Removes {@link DROPPED_DATA_KEYS} from a top-level object. */
function withoutDroppedKeys(data: ReadonlyJsonValue): ReadonlyJsonValue {
  if (!isJsonObject(data)) {
    return data;
  }
  return Object.fromEntries(Object.entries(data).filter(([key]) => !DROPPED_DATA_KEYS.has(key)));
}

/**
 * The retry-safety keys of oversized data, marked as truncated: each kept only when it holds a
 * number, a boolean, or a string of at most {@link MAX_RETRY_SAFETY_STRING_LENGTH} characters.
 */
function retrySafetySubset(data: ReadonlyJsonValue): ReadonlyJsonValue {
  const kept = isJsonObject(data)
    ? RETRY_SAFETY_KEYS.filter((key) => isKeptScalar(data[key])).map((key) => [key, data[key]])
    : [];
  return { ...Object.fromEntries(kept), truncated: true };
}

/** True for a JSON object. */
function isJsonObject(
  value: ReadonlyJsonValue,
): value is { readonly [key: string]: ReadonlyJsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a number, a boolean, or a string short enough to keep. */
function isKeptScalar(value: ReadonlyJsonValue | undefined): boolean {
  if (typeof value === "string") {
    return value.length <= MAX_RETRY_SAFETY_STRING_LENGTH;
  }
  return typeof value === "number" || typeof value === "boolean";
}
