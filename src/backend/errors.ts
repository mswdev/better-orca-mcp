import type { OperationAddress } from "../catalog/operation.js";
import type { TargetName } from "../fleet/target.js";

/**
 * A read-only JSON value, as `JSON.parse` returns one: used for Orca's own error `data`.
 */
export type ReadonlyJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly ReadonlyJsonValue[]
  | { readonly [key: string]: ReadonlyJsonValue };

/** Every way a backend call can fail. Closed: add a code here before using it. */
export const ORCA_BACKEND_ERROR_CODES = [
  "target_unreachable",
  "target_unauthenticated",
  "timeout",
  "cancelled",
  "not_supported",
  "incompatible_protocol",
  "invalid_arguments",
  "target_selection_rejected",
  "backend_unavailable",
  "orca_error",
  "internal",
] as const;

/** One of {@link ORCA_BACKEND_ERROR_CODES}. */
export type OrcaBackendErrorCode = (typeof ORCA_BACKEND_ERROR_CODES)[number];

/** Codes worth retrying unchanged: the target may come back, or the call may finish next time. */
const RETRYABLE_CODES: ReadonlySet<OrcaBackendErrorCode> = new Set([
  "target_unreachable",
  "timeout",
]);

/** A client-safe sentence per code, used when the backend has nothing more specific to say. */
export const DEFAULT_ORCA_BACKEND_ERROR_MESSAGES: Readonly<Record<OrcaBackendErrorCode, string>> = {
  target_unreachable: "The target's Orca could not be reached.",
  target_unauthenticated: "The target's Orca refused this server's pairing.",
  timeout: "The call to Orca did not finish in time.",
  cancelled: "The call to Orca was cancelled.",
  not_supported: "The target's Orca version does not support this operation.",
  incompatible_protocol: "The target's Orca speaks an incompatible protocol version.",
  invalid_arguments: "The arguments are not valid for this operation.",
  target_selection_rejected:
    "Arguments may not choose a target or pairing; name the target instead.",
  backend_unavailable: "No Orca backend is available for this call.",
  orca_error: "Orca reported an error.",
  internal: "An internal error occurred while calling Orca.",
};

/** Everything needed to build an {@link OrcaBackendError}. */
export interface OrcaBackendErrorOptions {
  /** What went wrong. */
  code: OrcaBackendErrorCode;
  /** Client-safe explanation; defaults to the code's standard sentence. Never raw process output. */
  message?: string;
  /** The target the call was for, when known. */
  target?: TargetName;
  /** The operation the call was for, when known. */
  operation?: OperationAddress;
  /** Orca's own error code, for `orca_error` (Orca answered `ok: false`). */
  orcaCode?: string;
  /**
   * Orca's own error `data`, which a caller needs to retry safely: for example whether the
   * call's effects were applied (`effectsApplied`), whether the request was sent at all
   * (`requestSent`), or a request id to replay. The backend sets it only after redacting it at
   * the content level (`redactValue(data, "content")`, so ids and cursors survive) and bounding
   * its size; never raw. Omitted when Orca sent none.
   *
   * Orca reference (pinned commit): `hasNoEffects` and `isRequestUnsent` in
   * `src/cli/runtime/connection/client-error-recovery.ts`.
   */
  orcaData?: ReadonlyJsonValue;
  /** Whether retrying unchanged may succeed; defaults by code. */
  retryable?: boolean;
  /** Underlying failure, for server-side logs only. Must already be redacted. */
  cause?: unknown;
}

/** The fields of an {@link OrcaBackendError} that may be returned to an MCP client. */
export interface ClientSafeBackendError {
  readonly code: OrcaBackendErrorCode;
  readonly message: string;
  readonly target?: TargetName;
  readonly operation?: OperationAddress;
  readonly orcaCode?: string;
  /** Orca's own error `data`, already redacted and bounded (see `OrcaBackendErrorOptions`). */
  readonly orcaData?: ReadonlyJsonValue;
  readonly retryable: boolean;
}

/**
 * The one error type every backend throws. Its message is safe to show to an MCP client:
 * it never contains raw process output, pairing codes or tokens.
 */
export class OrcaBackendError extends Error {
  /** What went wrong. */
  readonly code: OrcaBackendErrorCode;
  /** The target the call was for, when known. */
  readonly target?: TargetName;
  /** The operation the call was for, when known. */
  readonly operation?: OperationAddress;
  /** Orca's own error code, for `orca_error`. */
  readonly orcaCode?: string;
  /** Orca's own error `data`, already redacted and bounded (see `OrcaBackendErrorOptions`). */
  readonly orcaData?: ReadonlyJsonValue;
  /** Whether retrying unchanged may succeed. */
  readonly retryable: boolean;

  /**
   * Builds a backend error.
   *
   * @param options - Code, optional client-safe message, call details and redacted cause.
   */
  constructor(options: OrcaBackendErrorOptions) {
    super(options.message ?? DEFAULT_ORCA_BACKEND_ERROR_MESSAGES[options.code], {
      cause: options.cause,
    });
    this.name = "OrcaBackendError";
    this.code = options.code;
    this.target = options.target;
    this.operation = options.operation;
    this.orcaCode = options.orcaCode;
    this.orcaData = options.orcaData;
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(options.code);
  }

  /**
   * Returns the fields that may be shown to an MCP client (everything except `cause` and the stack).
   *
   * @returns A plain object, with unset optional fields omitted.
   */
  toClientError(): ClientSafeBackendError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.target === undefined ? {} : { target: this.target }),
      ...(this.operation === undefined ? {} : { operation: this.operation }),
      ...(this.orcaCode === undefined ? {} : { orcaCode: this.orcaCode }),
      ...(this.orcaData === undefined ? {} : { orcaData: this.orcaData }),
    };
  }
}

/**
 * Checks whether a caught value is an {@link OrcaBackendError}.
 *
 * @param value - Anything thrown.
 * @returns True when `value` is an `OrcaBackendError`.
 */
export function isOrcaBackendError(value: unknown): value is OrcaBackendError {
  return value instanceof OrcaBackendError;
}
