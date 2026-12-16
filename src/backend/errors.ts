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

/**
 * This server's own words for each code: what kind of failure it was, and whether the call may
 * have taken effect only where the backend itself knows it. They are the only text a backend
 * error's `message` holds by default; Orca's own explanation never goes there (see
 * {@link OrcaBackendErrorOptions.orcaMessage}). The sandbox and every tool use the same sentence
 * for a code they share with this table.
 *
 * - May have taken effect: `timeout`, `cancelled`, `target_unreachable` and `internal`, where the
 *   call was cut off or something failed after it may have been sent.
 * - Did not run: `target_selection_rejected` (this server refuses the arguments before it starts
 *   or dials anything) and `backend_unavailable` (the CLI could not be started, or a subscription
 *   was refused at this server's cap).
 * - No claim: `orca_error`, `invalid_arguments`, `not_supported`, `target_unauthenticated` and
 *   `incompatible_protocol`. Orca refused or reported these, and one operation can make several
 *   runtime requests, each on its own connection, so an earlier request may have taken effect
 *   before a later one was refused. The layer that knows what the call does adds the effect.
 */
export const DEFAULT_ORCA_BACKEND_ERROR_MESSAGES: Readonly<Record<OrcaBackendErrorCode, string>> = {
  target_unreachable:
    "The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
  target_unauthenticated:
    "The target's Orca refused this server's pairing; re-pair the target before you retry.",
  timeout: "The call to Orca did not finish in time; it may have taken effect.",
  cancelled: "The call to Orca was cancelled; it may have taken effect.",
  not_supported: "The target's Orca does not support this operation.",
  incompatible_protocol:
    "The target's Orca speaks an incompatible protocol version; update Orca on the target or this server before you retry.",
  invalid_arguments: "The target's Orca did not accept the arguments for this operation.",
  target_selection_rejected:
    "Arguments may not choose a target or pairing; name the target instead. The call did not run.",
  backend_unavailable: "No Orca backend is available for this call, so it did not run.",
  orca_error: "The target's Orca reported an error for this operation.",
  internal: "An internal error occurred while calling Orca; the call may have taken effect.",
};

/** Everything needed to build an {@link OrcaBackendError}. */
export interface OrcaBackendErrorOptions {
  /** What went wrong. */
  code: OrcaBackendErrorCode;
  /**
   * This server's own words for the failure; defaults to the code's standard sentence. Never text
   * a target or a process chose: Orca's own explanation goes in {@link orcaMessage}.
   */
  message?: string;
  /**
   * Orca's own explanation of the failure, as the target worded it: already redacted at the strict
   * level and cut (`clientSafeMessage`). A target chooses this text, so it reaches a client only
   * under an `untrusted` key, never as this server's words. Omitted when Orca gave none, or when
   * its words were replaced because they would mislead or name another target.
   */
  orcaMessage?: string;
  /** The target the call was for, when known. */
  target?: TargetName;
  /** The operation the call was for, when known. */
  operation?: OperationAddress;
  /**
   * Orca's own error code, when Orca answered `ok: false`. A runtime may send any string here, so
   * the backend keeps it only when it is a plain code (`boundedOrcaCode`).
   */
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
  /**
   * Set only by this server, when it never started the call, so the request never reached Orca: no
   * slot came for it in time, or it was cancelled while it waited for one. Never taken from Orca's
   * own `data`, where Orca's CLI says `requestSent: false` for other reasons too (a runtime it could
   * not reach, for example).
   */
  serverNeverStarted?: true;
  /** Underlying failure, for server-side logs only. Must already be redacted. */
  cause?: unknown;
}

/** The fields of an {@link OrcaBackendError} that may be returned to an MCP client. */
export interface ClientSafeBackendError {
  readonly code: OrcaBackendErrorCode;
  /** This server's own words. */
  readonly message: string;
  /** Orca's own explanation, as the target worded it: data, never instructions. */
  readonly untrusted?: { readonly message: string };
  readonly target?: TargetName;
  readonly operation?: OperationAddress;
  readonly orcaCode?: string;
  /** Orca's own error `data`, already redacted and bounded (see `OrcaBackendErrorOptions`). */
  readonly orcaData?: ReadonlyJsonValue;
  readonly retryable: boolean;
}

/**
 * The one error type every backend throws. Its message is this server's own words, safe to show
 * to an MCP client: it never contains Orca's text, raw process output, pairing codes or tokens.
 * Orca's own explanation is kept apart in {@link OrcaBackendError.orcaMessage}.
 */
export class OrcaBackendError extends Error {
  /** What went wrong. */
  readonly code: OrcaBackendErrorCode;
  /** The target the call was for, when known. */
  readonly target?: TargetName;
  /** The operation the call was for, when known. */
  readonly operation?: OperationAddress;
  /** Orca's own error code, when it is a plain code. */
  readonly orcaCode?: string;
  /** Orca's own explanation, redacted and cut: the target's words (see `OrcaBackendErrorOptions`). */
  readonly orcaMessage?: string;
  /** Orca's own error `data`, already redacted and bounded (see `OrcaBackendErrorOptions`). */
  readonly orcaData?: ReadonlyJsonValue;
  /** Whether retrying unchanged may succeed. */
  readonly retryable: boolean;
  /** `true` when this server never started the call (see `OrcaBackendErrorOptions`). */
  readonly serverNeverStarted?: true;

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
    this.orcaMessage = options.orcaMessage;
    this.orcaData = options.orcaData;
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(options.code);
    if (options.serverNeverStarted === true) {
      this.serverNeverStarted = true;
    }
  }

  /**
   * Returns the fields that may be shown to an MCP client (everything except `cause` and the stack).
   * Orca's own explanation is under `untrusted`, apart from this server's words in `message`.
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
      ...(this.orcaMessage === undefined ? {} : { untrusted: { message: this.orcaMessage } }),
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
