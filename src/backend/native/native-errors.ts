import { boundedOrcaData, type CallContext, clientSafeMessage } from "../_shared/error-shaping.js";
import { OrcaBackendError, type OrcaBackendErrorCode } from "../errors.js";
import {
  RemoteRuntimeClientError,
  RuntimeClientError,
  redactOrchestrationCompatibilitySecrets,
} from "./orca-client.js";

/** A failure Orca reported: an `ok: false` reply's error, or a client error it threw. */
export interface OrcaFailure {
  /** Orca's error code. */
  readonly code: string;
  /** Orca's message; may name paths or hosts, so it is redacted before use. */
  readonly message: string;
  /** Orca's structured data, if any. */
  readonly data?: unknown;
  /** For a paired runtime, which step of connecting failed. */
  readonly pairingStage?: string;
}

/**
 * Orca's code for a reply a client will not read (`RUNTIME_RPC_REPLY_TOO_LARGE_CODE`,
 * `src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts:11` at the pinned commit).
 */
export const REPLY_TOO_LARGE_CODE = "reply_too_large";

/**
 * Orca ran a call and staged its answer, and the answer is longer than this server reads: Orca's
 * reader refused it before reading any part. Orca has finished the call by the time it stages the
 * answer, so a call that changes something has taken effect.
 */
export class StagedReplyTooLargeError extends Error {
  /**
   * @param maxLength - The longest answer this server reads, in characters.
   */
  constructor(readonly maxLength: number) {
    super(
      `Orca ran the call, but its answer is longer than this server reads at once ` +
        `(${maxLength} characters, set by ORCA_MCP_OUTPUT_LIMIT_BYTES). If the call changes ` +
        "something, it has taken effect: check before you retry it.",
    );
    this.name = "StagedReplyTooLargeError";
  }
}

/** One row of the failure table: which failures it matches, and what they become. */
interface FailureRule {
  /** Orca reference (pinned commit) for the codes this row matches. */
  readonly source: string;
  readonly matches: (failure: OrcaFailure) => boolean;
  readonly code: OrcaBackendErrorCode;
  /** Replaces Orca's message, when Orca's would mislead. */
  readonly message?: string;
}

/** Codes Orca uses when a runtime cannot be reached or is too busy to answer. */
const UNREACHABLE_CODES: ReadonlySet<string> = new Set([
  "remote_runtime_unavailable",
  "runtime_unavailable",
  "remote_runtime_busy",
  "runtime_busy",
  "runtime_rpc_queue_overloaded",
  "reconnecting",
]);

/** First match wins. Unmatched failures become `orca_error` with Orca's code. */
const FAILURE_RULES: readonly FailureRule[] = [
  {
    source: "src/shared/remote-runtime/requests/remote-runtime-request-response-router.ts:73-84",
    matches: (failure) =>
      failure.code === "invalid_runtime_response" && failure.pairingStage === "host-identity",
    code: "target_unauthenticated",
    message: "The target did not prove the identity saved in its pairing; re-pair it.",
  },
  {
    source:
      "src/shared/remote-runtime/requests/remote-runtime-subscription-frame-router.ts:108-113; src/shared/remote-runtime/remote-runtime-client-framing.ts:238",
    matches: (failure) => failure.code === "unauthorized",
    code: "target_unauthenticated",
  },
  {
    source:
      "src/shared/remote-runtime/remote-runtime-client-error-classification.ts:7-16; src/cli/runtime/connection/transport.ts",
    matches: (failure) => UNREACHABLE_CODES.has(failure.code),
    code: "target_unreachable",
  },
  {
    source:
      "src/shared/remote-runtime/requests/remote-runtime-request-socket.ts; src/cli/runtime/connection/transport.ts:90",
    matches: (failure) => failure.code === "runtime_timeout" || failure.code === "timeout",
    code: "timeout",
  },
  {
    source: "src/main/runtime/rpc/dispatch/rpc-request-admission-prologue.ts:79,107-115",
    matches: (failure) =>
      failure.code === "method_not_found" || failure.code === "method_not_supported",
    code: "not_supported",
  },
  {
    source:
      "src/main/runtime/rpc/dispatch/dispatcher-request-parsing.ts:19-24; src/main/runtime/rpc/responses/dispatcher-error-response.ts:17",
    matches: (failure) => failure.code === "invalid_argument",
    code: "invalid_arguments",
  },
];

/**
 * Turns an Orca failure into the backend's error. Orca's code is always kept in `orcaCode`;
 * its message is redacted at the strict level and cut; its data is scrubbed with Orca's own
 * orchestration-secret redaction, then redacted at the content level and bounded.
 *
 * @param failure - The failure Orca reported.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapOrcaFailure(failure: OrcaFailure, context: CallContext): OrcaBackendError {
  const rule = FAILURE_RULES.find((candidate) => candidate.matches(failure));
  const orcaData = boundedOrcaData(redactOrchestrationCompatibilitySecrets(failure.data));
  return new OrcaBackendError({
    code: rule?.code ?? "orca_error",
    message: rule?.message ?? clientSafeMessage(failure.message),
    target: context.target,
    operation: context.operation,
    orcaCode: failure.code,
    ...(orcaData === undefined ? {} : { orcaData }),
  });
}

/**
 * Turns anything thrown while talking to Orca into the backend's error. Orca's client errors go
 * through {@link mapOrcaFailure}; a backend error passes through; a staged answer too long to read
 * is `internal`, as the CLI's excess output is, with its own message; anything else is
 * `internal`, with no detail, because its text was never checked.
 *
 * @param error - What was thrown.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapThrown(error: unknown, context: CallContext): OrcaBackendError {
  if (error instanceof OrcaBackendError) {
    return error;
  }
  if (error instanceof StagedReplyTooLargeError) {
    // Its message holds only a number and a setting's name; nothing Orca wrote.
    const { target, operation } = context;
    return new OrcaBackendError({
      code: "internal",
      message: error.message,
      target,
      operation,
      orcaCode: REPLY_TOO_LARGE_CODE,
    });
  }
  if (error instanceof RemoteRuntimeClientError || error instanceof RuntimeClientError) {
    return mapOrcaFailure(orcaFailureOf(error), context);
  }
  return new OrcaBackendError({
    code: "internal",
    message: "The native backend failed unexpectedly.",
    target: context.target,
    operation: context.operation,
  });
}

/** The fields of an Orca client error that the failure table reads. */
function orcaFailureOf(error: RemoteRuntimeClientError | RuntimeClientError): OrcaFailure {
  const stage = error instanceof RemoteRuntimeClientError ? error.pairingStage : undefined;
  return {
    code: error.code,
    message: error.message,
    ...(error.data === undefined ? {} : { data: error.data }),
    ...(stage === undefined ? {} : { pairingStage: stage }),
  };
}
