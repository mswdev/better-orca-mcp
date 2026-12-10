import type { OperationAddress } from "../catalog/operation.js";
import type { Target, TargetName } from "../fleet/target.js";
import type { OrcaBackendError } from "./errors.js";
import type { BackendRequest } from "./request.js";

/** The two backend implementations: the Orca CLI, and the native protocol client. */
export type BackendKind = "cli" | "native";

/** Facts about how a call ran, returned with every result. */
export interface BackendResultMeta {
  /** The target the call ran on. */
  readonly target: TargetName;
  /** The operation that ran. */
  readonly operation: OperationAddress;
  /** Which backend ran it. */
  readonly backend: BackendKind;
  /** Wall time of the call in milliseconds. */
  readonly durationMs: number;
  /** The answering Orca runtime's id, when Orca reported one. */
  readonly runtimeId?: string;
  /** True when output was cut at the output limit. */
  readonly truncated: boolean;
  /** Pass as `options.cursor` to fetch the rest of a truncated result. */
  readonly nextCursor?: string;
}

/** A normalised successful result. */
export interface BackendResult<Data = unknown> {
  /** Orca's result payload (the envelope's `result`), possibly truncated. */
  readonly data: Data;
  /** How the call ran. */
  readonly meta: BackendResultMeta;
}

/** One message from a subscription. */
export type BackendSubscriptionEvent =
  | { readonly type: "data"; readonly data: unknown }
  | { readonly type: "error"; readonly error: OrcaBackendError }
  | { readonly type: "end" };

/** A live subscription. */
export interface BackendSubscription {
  /**
   * Stops the subscription and releases its connection. Safe to call more than once.
   *
   * @returns Resolves once the subscription is closed.
   */
  close(): Promise<void>;
}

/** One way of calling Orca. */
export interface OrcaBackend {
  /** Which implementation this is. */
  readonly kind: BackendKind;

  /**
   * Runs one operation on one target.
   *
   * @param request - Target, operation, arguments and limits.
   * @returns The normalised result.
   * @throws OrcaBackendError for every failure, including Orca answering `ok: false`.
   */
  call(request: BackendRequest): Promise<BackendResult>;

  /**
   * Opens a subscription to a streaming operation. Only the native backend implements it.
   *
   * @param request - Target, streaming operation and its arguments.
   * @param onEvent - Receives each event, then an `error` or `end` event when it stops.
   * @returns A handle that closes the subscription.
   * @throws OrcaBackendError when the subscription cannot be opened.
   */
  subscribe?(
    request: BackendRequest,
    onEvent: (event: BackendSubscriptionEvent) => void,
  ): Promise<BackendSubscription>;
}

/** Picks the backend that should run an operation on a target. */
export interface BackendRouter {
  /**
   * Chooses a backend.
   *
   * @param target - Where the operation will run.
   * @param operation - What will run.
   * @returns The backend to use.
   * @throws OrcaBackendError `backend_unavailable` when no backend can reach the target, or
   *   `not_supported` when none can run the operation.
   */
  route(target: Target, operation: OperationAddress): Promise<OrcaBackend>;
}
