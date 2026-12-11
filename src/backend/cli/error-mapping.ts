import type { OperationAddress } from "../../catalog/operation.js";
import type { TargetName } from "../../fleet/target.js";
import { redactText, redactValue } from "../../redaction.js";
import { OrcaBackendError, type OrcaBackendErrorCode, type ReadonlyJsonValue } from "../errors.js";
import type { CliFailure } from "./envelope.js";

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
 * Keys of Orca's error `data` kept when the whole of it is too large: the ones a caller needs to
 * retry safely. Orca reference (pinned commit): `attachMutationRecovery`, `hasNoEffects` and
 * `isRequestUnsent` in `src/cli/runtime/connection/client-error-recovery.ts`.
 */
const RETRY_SAFETY_KEYS = ["effectsApplied", "requestSent", "orchestrationRequestId"] as const;

/**
 * Keys of Orca's error `data` that are always dropped. `knownEnvironments` lists this machine's
 * other pairings (`src/cli/hosts/execution-host-flag.ts:104,306`), which a caller limited to some
 * targets must not learn; `nextSteps` are Orca CLI command lines with selection flags that an MCP
 * client cannot use.
 */
const DROPPED_DATA_KEYS: ReadonlySet<string> = new Set(["knownEnvironments", "nextSteps"]);

/** Codes Orca uses when the runtime cannot be reached or is too busy to answer. */
const UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  "runtime_unavailable",
  "remote_runtime_unavailable",
  "remote_runtime_busy",
  "runtime_busy",
  "runtime_rpc_queue_overloaded",
  "reconnecting",
]);

/** The two sentences `describeRuntimeCompatBlock` starts a protocol refusal with. */
const PROTOCOL_BLOCK_PREFIXES = [
  "This Orca client is too old for the selected server.",
  "The selected Orca server is too old for this client.",
] as const;

/** One row of the failure table: which Orca failures it matches, and what they become. */
interface FailureRule {
  /** Orca reference (pinned commit) for the codes and messages this row matches. */
  readonly source: string;
  readonly matches: (failure: CliFailure) => boolean;
  readonly code: OrcaBackendErrorCode;
  /** Replaces Orca's message, when Orca's would mislead or name another target. */
  readonly message?: string;
  /** False drops Orca's data entirely. */
  readonly keepsData: boolean;
}

/** True when the failure is `invalid_argument` and its message starts with a prefix. */
function isInvalidArgument(failure: CliFailure, prefixes: readonly string[]): boolean {
  const message = failure.message ?? "";
  return (
    failure.code === "invalid_argument" && prefixes.some((prefix) => message.startsWith(prefix))
  );
}

/** True when `incompatible_runtime` comes from the protocol gate, not a missing feature. */
function isProtocolBlock(failure: CliFailure): boolean {
  const message = failure.message ?? "";
  return (
    failure.code === "incompatible_runtime" &&
    PROTOCOL_BLOCK_PREFIXES.some((prefix) => message.startsWith(prefix))
  );
}

/** First match wins. Unmatched failures become `orca_error` with Orca's code. */
const FAILURE_RULES: readonly FailureRule[] = [
  {
    source: "src/cli/arguments/args.ts:236,245; src/cli/dispatch/dispatch.ts:40",
    matches: (failure) => isInvalidArgument(failure, ["Unknown command: ", "Missing subcommand"]),
    code: "not_supported",
    message: "The target's Orca has no such command.",
    keepsData: true,
  },
  {
    // Callers can never pass --environment, so a command that needs it cannot run here.
    source: "src/cli/arguments/flags.ts:55; src/cli/specs/environment.ts",
    matches: (failure) => isInvalidArgument(failure, ["Missing required --environment"]),
    code: "not_supported",
    message: "This command needs an environment selector, which callers cannot pass.",
    keepsData: false,
  },
  {
    // The pairing this target was built from is gone from Orca's store, or its name is shared.
    source: "src/cli/hosts/execution-host-flag.ts:282,306",
    matches: (failure) =>
      isInvalidArgument(failure, [
        "Unknown Orca server in --environment",
        "Ambiguous Orca server in --environment",
      ]),
    code: "target_unauthenticated",
    message: "No single saved pairing matches this target; list the targets again or re-pair it.",
    keepsData: false,
  },
  {
    source: "src/cli/arguments/args.ts:269; RuntimeClientError('invalid_argument') under src/cli",
    matches: (failure) => failure.code === "invalid_argument" || failure.code === "invalid_params",
    code: "invalid_arguments",
    keepsData: true,
  },
  {
    source: "src/main/runtime/rpc/dispatch/rpc-request-admission-prologue.ts:79",
    matches: (failure) => failure.code === "method_not_found",
    code: "not_supported",
    keepsData: true,
  },
  {
    source:
      "src/cli/runtime/connection/remote-runtime-compat-gate.ts:108; src/shared/remote-runtime/protocol/protocol-compat.ts:53-61",
    matches: isProtocolBlock,
    code: "incompatible_protocol",
    keepsData: true,
  },
  {
    // An older target lacks a feature, for example src/cli/terminals/terminal-send.ts:50.
    source: "RuntimeClientError('incompatible_runtime') under src/cli",
    matches: (failure) => failure.code === "incompatible_runtime",
    code: "not_supported",
    keepsData: true,
  },
  {
    source:
      "src/shared/remote-runtime/remote-runtime-client-error-classification.ts:7-16; src/cli/runtime/connection/transport.ts:55",
    matches: (failure) => UNREACHABLE_CODES.has(failure.code ?? ""),
    code: "target_unreachable",
    keepsData: true,
  },
  {
    source:
      "src/cli/runtime/pairing/environment-pairing-exchange.ts:53-59; src/shared/remote-runtime/remote-runtime-client-framing.ts:238",
    matches: (failure) => failure.code === "unauthorized",
    code: "target_unauthenticated",
    keepsData: true,
  },
  {
    source: "src/cli/runtime/connection/transport.ts:90",
    matches: (failure) => failure.code === "runtime_timeout" || failure.code === "timeout",
    code: "timeout",
    keepsData: true,
  },
];

/**
 * Turns an `ok: false` envelope into the backend's error. Orca's code is always kept in
 * `orcaCode`; its message is redacted at the strict level and cut to
 * {@link MAX_ORCA_MESSAGE_LENGTH}; its data is redacted at the content level and bounded.
 *
 * @param failure - The parsed failure.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapCliFailure(failure: CliFailure, context: CallContext): OrcaBackendError {
  const rule = FAILURE_RULES.find((candidate) => candidate.matches(failure));
  const orcaData = rule?.keepsData === false ? undefined : boundedOrcaData(failure.data);
  return new OrcaBackendError({
    code: rule?.code ?? "orca_error",
    message: rule?.message ?? clientSafeMessage(failure.message),
    target: context.target,
    operation: context.operation,
    ...(failure.code === undefined ? {} : { orcaCode: failure.code }),
    ...(orcaData === undefined ? {} : { orcaData }),
  });
}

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

/** Orca's message, strictly redacted and cut, or `undefined` for the code's default. */
function clientSafeMessage(message: string | undefined): string | undefined {
  if (message === undefined || message.trim() === "") {
    return undefined;
  }
  return redactText(message).slice(0, MAX_ORCA_MESSAGE_LENGTH);
}

/** Orca's data, content-redacted, without dropped keys, and cut to the retry keys if too big. */
function boundedOrcaData(data: unknown): ReadonlyJsonValue | undefined {
  if (data === undefined) {
    return undefined;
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

/** The retry-safety keys of oversized data, marked as truncated. */
function retrySafetySubset(data: ReadonlyJsonValue): ReadonlyJsonValue {
  const kept = isJsonObject(data)
    ? RETRY_SAFETY_KEYS.filter((key) => isScalar(data[key])).map((key) => [key, data[key]])
    : [];
  return { ...Object.fromEntries(kept), truncated: true };
}

/** True for a JSON object. */
function isJsonObject(
  value: ReadonlyJsonValue,
): value is { readonly [key: string]: ReadonlyJsonValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True for a string, number or boolean. */
function isScalar(value: ReadonlyJsonValue | undefined): boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}
