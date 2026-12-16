import {
  ANSWER_MEMORY_FULL_MESSAGE,
  ANSWER_TOO_LARGE_MESSAGE,
  answerMemoryFullError,
  answerTooLargeError,
} from "../_shared/answer-limits.js";
import {
  boundedOrcaCode,
  boundedOrcaData,
  type CallContext,
  clientSafeMessage,
} from "../_shared/error-shaping.js";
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
 * Orca ran a call and its answer is larger than this server reads. A staged answer is longer than
 * `MAX_STAGED_REPLY_LENGTH` (refused before any part is read), or holds more values or a deeper
 * nesting than Orca's own clients parse (refused before it is parsed). A local runtime's answer is
 * a line longer than `MAX_ANSWER_BYTES` (refused before the rest is read), or holds more values,
 * row breaks or nesting than `ANSWER_TEXT_LIMITS` allow (refused before it is parsed). Orca has
 * finished the call by the time it answers, so a call that changes something has taken effect.
 */
export class ReplyTooLargeError extends Error {
  constructor() {
    super(ANSWER_TOO_LARGE_MESSAGE);
    this.name = "ReplyTooLargeError";
  }
}

/**
 * Thrown when the server's budget for answer text refused a call's answer (`AnswerBudget`), read
 * from the call's account after Orca's client or the local reader stopped. Orca has finished the
 * call by the time it answers, so a call that changes something has taken effect.
 */
export class AnswerMemoryFullError extends Error {
  constructor() {
    super(ANSWER_MEMORY_FULL_MESSAGE);
    this.name = "AnswerMemoryFullError";
  }
}

/** One row of the failure table: which failures it matches, and what they become. */
interface FailureRule {
  /** Orca reference (pinned commit) for the codes this row matches. */
  readonly source: string;
  readonly matches: (failure: OrcaFailure) => boolean;
  readonly code: OrcaBackendErrorCode;
  /**
   * This server's words for the failure, in place of the code's standard sentence. When set,
   * Orca's own message is dropped, not passed on under `untrusted`: it would mislead.
   */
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
 * Turns an Orca failure into the backend's error. Its `message` is this server's words: the row's
 * own sentence, or the code's standard one. Orca's message, redacted at the strict level and cut,
 * goes in `orcaMessage` (the target's words) unless the row replaced it. Orca's code is kept in
 * `orcaCode` when it is a plain code; its data is scrubbed with Orca's own orchestration-secret
 * redaction, then redacted at the content level and bounded.
 *
 * @param failure - The failure Orca reported.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapOrcaFailure(failure: OrcaFailure, context: CallContext): OrcaBackendError {
  const rule = FAILURE_RULES.find((candidate) => candidate.matches(failure));
  const orcaData = boundedOrcaData(redactOrchestrationCompatibilitySecrets(failure.data));
  const orcaMessage = rule?.message === undefined ? clientSafeMessage(failure.message) : undefined;
  const orcaCode = boundedOrcaCode(failure.code);
  return new OrcaBackendError({
    code: rule?.code ?? "orca_error",
    ...(rule?.message === undefined ? {} : { message: rule.message }),
    target: context.target,
    operation: context.operation,
    ...(orcaCode === undefined ? {} : { orcaCode }),
    ...(orcaMessage === undefined ? {} : { orcaMessage }),
    ...(orcaData === undefined ? {} : { orcaData }),
  });
}

/**
 * Turns anything thrown while talking to Orca into the backend's error. Orca's client errors go
 * through {@link mapOrcaFailure}; a backend error passes through; a staged answer too long to read
 * is `internal`, as the CLI's excess output is, with its own message, and so is an answer the
 * budget for answer text refused; anything else is `internal`, with no detail, because its text
 * was never checked.
 *
 * @param error - What was thrown.
 * @param context - The call it belongs to.
 * @returns The mapped error.
 */
export function mapThrown(error: unknown, context: CallContext): OrcaBackendError {
  if (error instanceof OrcaBackendError) {
    return error;
  }
  if (error instanceof ReplyTooLargeError) {
    return answerTooLargeError(context);
  }
  if (error instanceof AnswerMemoryFullError) {
    return answerMemoryFullError(context);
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
