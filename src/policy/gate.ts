import type { BackendResult } from "../backend/backend.js";
import type { OrcaBackendError } from "../backend/errors.js";
import type { BackendArgs, BackendCallOptions } from "../backend/request.js";
import type { OperationAddress, OperationClass } from "../catalog/operation.js";
import type { Target } from "../fleet/target.js";
import type { AuthContext } from "./auth-context.js";
import type { ConfirmFn } from "./confirmation.js";
import type { TransportMode } from "./tier.js";

/** Which part of the server is asking. */
export type RequestOrigin = "tool" | "sandbox" | "resource";

/** Why the gate refused. Closed: add a reason here before using it. */
export const POLICY_DENIAL_REASONS = [
  /** The caller's tier does not allow the operation's class. */
  "tier",
  /** A `self` operation (acts on this server's machine) was requested over HTTP. */
  "self_over_http",
  /** The operation has no class, so it needs the `full` tier (default deny). */
  "unclassified",
  /** An operator deny pattern matches the operation. */
  "denied_by_pattern",
  /** The target is not in the operator's target allow-list. */
  "target_not_allowed",
  /** The human declined the confirmation prompt. */
  "confirmation_declined",
  /** Confirmation was needed but the client cannot show a prompt, or no prompt was supplied. */
  "confirmation_unavailable",
  /** The prompt was sent; the call is retried with the answer (MCP `input_required`). */
  "confirmation_pending",
  /** A sandbox script asked for a `destructive` operation in the `full-confirm` tier. */
  "sandbox_destructive",
  /**
   * The call's arguments do not fit the command at the pinned Orca release: an unknown flag, a
   * flag that selects a target or that the backend sets, a value of the wrong kind, positionals Orca
   * would hand to another command, or a flag that opens a path on this server for a paired target.
   */
  "arguments_refused",
  /**
   * The pinned catalog has no such command or runtime method, so nothing shows that it does not act
   * on this server's own machine; refused over HTTP in every tier.
   */
  "uncatalogued_over_http",
  /** The runtime method streams its results (a subscription), and a call answers only once. */
  "streaming_method",
  /**
   * The runtime method ends a subscription or a watch. This server manages its own subscriptions,
   * and a client has none of its own to end, so it is refused in every tier.
   */
  "subscription_method",
  /**
   * The runtime method may be called only through one tool, which checks what the call answers
   * (`RPC_TOOL_ONLY_METHODS`), and this call came from another; refused in every tier.
   */
  "tool_only_method",
  /**
   * The call makes the CLI open a path on the machine running this server (a local-path flag, or a
   * positional that fills one); refused over HTTP in every tier, because that machine holds the
   * server's pairing and OAuth stores.
   */
  "local_path_over_http",
  /**
   * The request set a class limit (`PolicyRequest.classLimit`) and the class the gate applied to
   * the call is a different one, or the operation has none.
   */
  "class_limit",
] as const;

/** One of {@link POLICY_DENIAL_REASONS}. */
export type PolicyDenialReason = (typeof POLICY_DENIAL_REASONS)[number];

/** Everything the gate decides from. */
export interface PolicyRequest {
  /** Who is calling. */
  readonly auth: AuthContext;
  /** How the caller reached the server. */
  readonly mode: TransportMode;
  /** Name of the MCP tool (or resource or prompt) on whose behalf the call is made. */
  readonly tool: string;
  /** Which part of the server is asking. */
  readonly origin: RequestOrigin;
  /** Where the operation would run. */
  readonly target: Target;
  /** What would run. */
  readonly operation: OperationAddress;
  /** Asks the human to confirm; without it, a confirmation the tier requires is `unavailable`. */
  readonly confirm?: ConfirmFn;
  /**
   * When set, the call runs only if the class the gate applies to it (after its argument rule and
   * any local-path floor) is exactly this one; any other class, or none, is refused as
   * `class_limit`. A caller that promises to do no more than read sets `read`. It is checked after
   * the operator's and the arguments' refusals and before the tier matrix, so a limited call never
   * reaches a confirmation prompt. It can only refuse a call, never allow one.
   */
  readonly classLimit?: OperationClass;
}

/** A request to decide on before the call runs, with the call's arguments when they are known. */
export interface PolicyQuery extends PolicyRequest {
  /**
   * The arguments the call will run with. Without them, an operation whose class depends on its
   * arguments (an argument rule in the classification table) is decided by its stricter class.
   */
  readonly args?: BackendArgs;
}

/** The gate allowed the operation. */
export interface PolicyAllowed {
  readonly allowed: true;
  /** The operation's class; `undefined` only for an unclassified operation in the `full` tier. */
  readonly operationClass: OperationClass | undefined;
  /** True when a human confirmed the operation through the client. */
  readonly confirmedByHuman: boolean;
}

/** The gate refused the operation. */
export interface PolicyDenied {
  readonly allowed: false;
  /** Why. */
  readonly reason: PolicyDenialReason;
  /** Explanation safe to show to the client. */
  readonly message: string;
  /** The operation's class, when it has one. */
  readonly operationClass?: OperationClass;
}

/** The gate's verdict on one request. */
export type PolicyDecision = PolicyAllowed | PolicyDenied;

/** A request plus what the backend needs to run it. */
export interface PolicyCall extends PolicyRequest {
  /** Arguments for the operation. */
  readonly args: BackendArgs;
  /** Limits and controls. */
  readonly options?: BackendCallOptions;
}

/** What happened to a call that went through the gate. */
export type PolicyExecution =
  | { readonly status: "denied"; readonly decision: PolicyDenied }
  | {
      readonly status: "succeeded";
      readonly decision: PolicyAllowed;
      readonly result: BackendResult;
    }
  | {
      readonly status: "failed";
      /**
       * The gate's decision. Absent when the call failed before the gate decided: its arguments
       * did not fit the operation, or an unexpected error stopped the decision. Never invented.
       */
      readonly decision?: PolicyAllowed;
      readonly error: OrcaBackendError;
    };

/**
 * The single entry to every backend. Tools, resources, prompts and sandbox scripts reach Orca
 * only through `execute`; nothing else above `policy/` may import a backend's values.
 */
export interface PolicyGate {
  /**
   * Decides whether a request may run, asking the human through `request.confirm` when the
   * tier requires it. Does not call any backend. A denial is recorded in the audit log with the
   * arguments given; an allowance is not, because the call that follows through `execute` records
   * its own decision.
   *
   * @param request - Caller, transport, origin, target and operation, and the call's arguments
   *   when they are known.
   * @returns The decision.
   */
  authorize(request: PolicyQuery): Promise<PolicyDecision>;

  /**
   * Authorizes the call, records it in the audit log, and runs it through the `BackendRouter`.
   * Never rejects: a denial, a backend failure and an unexpected error (wrapped as an
   * `OrcaBackendError` with code `internal`) all come back as a {@link PolicyExecution}.
   *
   * @param call - The request plus arguments and limits.
   * @returns What happened.
   */
  execute(call: PolicyCall): Promise<PolicyExecution>;
}
