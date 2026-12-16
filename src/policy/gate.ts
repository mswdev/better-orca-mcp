import type { AnswerRun, AnswerTurns } from "../backend/_shared/answer-turns.js";
import type {
  BackendResult,
  BackendSubscription,
  BackendSubscriptionEvent,
} from "../backend/backend.js";
import type { OrcaBackendError } from "../backend/errors.js";
import type { BackendArgs, BackendCallOptions } from "../backend/request.js";
import type { OperationAddress, OperationClass } from "../catalog/operation.js";
import type { Target, TargetName } from "../fleet/target.js";
import type { AuthContext } from "./auth-context.js";
import type { ConfirmFn } from "./confirmation.js";
import type { TransportMode } from "./tier.js";

/**
 * Which part of the server is asking. `server` is the server itself, opening one of its own
 * live-event subscriptions (`PolicyGate.openServerSubscription`) for no client in particular.
 */
export type RequestOrigin = "tool" | "sandbox" | "resource" | "server";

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

/**
 * A call's limits and controls, with the run its answer is read in: required, so a caller of
 * `execute` cannot leave an answer's steps out of the server's turns.
 */
export interface PolicyCallOptions extends BackendCallOptions {
  /** The call's answer turns, opened in {@link PolicyGate.turns} by the caller, closed by it. */
  readonly answerRun: AnswerRun;
}

/** A request plus what the backend needs to run it. */
export interface PolicyCall extends PolicyRequest {
  /** Arguments for the operation. */
  readonly args: BackendArgs;
  /** Limits and controls, with the call's answer run. */
  readonly options: PolicyCallOptions;
}

/**
 * One stream the server itself subscribes to, to keep its live-event journal. Every one is
 * host-wide at the pinned release: one subscription covers the whole runtime, with no per-session
 * or per-worktree parameter. Nothing a client sends chooses a stream or its parameters.
 */
export interface ServerStream {
  /** The runtime method that streams. */
  readonly operation: OperationAddress;
  /** The exact parameters sent; `undefined` for none. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/** The names of {@link SERVER_STREAMS}, in the order a target's streams are opened. */
export const SERVER_STREAM_NAMES = ["agentStatus", "sessionTabs", "notifications"] as const;

/** One of {@link SERVER_STREAM_NAMES}. */
export type ServerStreamName = (typeof SERVER_STREAM_NAMES)[number];

/**
 * The fixed table of streams the server may open, and the only one: the gate opens nothing else.
 * Each must be catalogued, classified `read`, and host-wide; one that is not classified `read` is
 * refused when opened (default deny), so a stream whose class arrives later starts working with no
 * code change. Sources are at the commit in `orca-pin.json`:
 *
 * - `agentStatus`: `src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-status-stream.ts:50-127`,
 *   params `null`. A snapshot of every chat session, then `status` and `removed` updates.
 * - `sessionTabs`: `src/main/runtime/rpc/methods/session-tabs/session-tabs.ts:272-277`, no
 *   params (`scope` left out, so terminal tabs are included). A `snapshots` frame per worktree,
 *   then a whole `updated` frame per worktree change.
 * - `notifications`: `src/main/runtime/rpc/methods/notifications/notifications.ts:53-84`, no
 *   params (`includeDesktopSuppressed` left out, so Orca's default filter applies). A `ready`
 *   event, then `notification` and `dismiss` events.
 */
export const SERVER_STREAMS: Readonly<Record<ServerStreamName, ServerStream>> = {
  agentStatus: { operation: { surface: "rpc", name: "agentSession.subscribeStatus" } },
  sessionTabs: { operation: { surface: "rpc", name: "session.tabs.subscribeAll" } },
  notifications: { operation: { surface: "rpc", name: "notifications.subscribe" } },
};

/**
 * The client-safe message when an allowed call, or a read of the journal, is refused because the
 * audit log could not record it.
 */
export const AUDIT_UNAVAILABLE_MESSAGE =
  "The call was not run because the audit log could not record it.";

/**
 * Thrown by {@link PolicyGate.recordStreamRead} when the audit log cannot record a read of the
 * journal. The read then returns nothing, as an allowed call is not run when its decision cannot
 * be recorded; clients see the same `internal` error a call gets, with
 * {@link AUDIT_UNAVAILABLE_MESSAGE}.
 */
export class AuditUnavailableError extends Error {
  /** The code clients see. */
  readonly code = "internal";

  constructor() {
    super(AUDIT_UNAVAILABLE_MESSAGE);
    this.name = "AuditUnavailableError";
  }

  /**
   * The error as a client sees it.
   *
   * @returns The code, the message, and that calling again unchanged may not succeed.
   */
  toClientError(): {
    readonly code: "internal";
    readonly message: string;
    readonly retryable: false;
  } {
    return { code: this.code, message: this.message, retryable: false };
  }
}

/**
 * The client id the server's own subscriptions are authorized and audited under. The principal
 * is at the `observe` tier, whatever its clients' tiers, so only a `read` stream opens.
 */
export const SERVER_PRINCIPAL_ID = "better-orca-mcp";

/**
 * What a server subscription delivers: the backend's events, with its notice that the target's
 * runtime restarted turned into an event of its own, so nothing above the gate reads the
 * backend's notice format.
 */
export type ServerStreamEvent =
  | Exclude<BackendSubscriptionEvent, { readonly type: "data" }>
  | { readonly type: "data"; readonly data: unknown }
  | { readonly type: "runtime_changed" };

/** A request to open one stream of {@link SERVER_STREAMS} on one target. */
export interface ServerSubscriptionRequest {
  /** Which stream: a name from the fixed table, never an address. */
  readonly stream: ServerStreamName;
  /** A paired target from the allow-list-filtered registry. */
  readonly target: Target;
  /** The transport this process serves; the tier matrix is read for it. */
  readonly mode: TransportMode;
  /**
   * Receives each event. A `data` event's payload is content-redacted; `runtime_changed` says the
   * target's Orca restarted and the stream's events now come from the new one; `error` and `end`
   * are final. Never called after the subscription's `close()` resolves.
   */
  readonly onEvent: (event: ServerStreamEvent) => void;
}

/** What opening a server subscription came to. */
export type ServerSubscriptionOpening =
  | { readonly status: "opened"; readonly subscription: BackendSubscription }
  | { readonly status: "refused"; readonly decision: PolicyDenied }
  | { readonly status: "failed"; readonly error: OrcaBackendError };

/** A caller's read of the journal's events from one stream on one target. */
export interface StreamReadQuery
  extends Omit<PolicyRequest, "operation" | "confirm" | "classLimit"> {
  /** Which stream's events the caller would receive. */
  readonly stream: ServerStreamName;
}

/** How many events one caller received from one stream on one target. */
export interface StreamReadCount {
  readonly target: TargetName;
  readonly stream: ServerStreamName;
  readonly eventCount: number;
}

/** One allowed read of the journal, for the audit log. Never holds an event's content. */
export interface StreamReadRecord {
  readonly auth: AuthContext;
  readonly tool: string;
  readonly origin: RequestOrigin;
  /** Every target and stream read, with how many events each gave. */
  readonly reads: readonly StreamReadCount[];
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
   * The server's one queue of answer steps, the one its backends take turns in. A caller of
   * `execute` opens a run in it, passes the run as `options.answerRun`, takes the turns of its own
   * steps after the gate returns (its redaction pass, the tool's output) in that run, and closes
   * the run once the last of them has run.
   */
  readonly turns: AnswerTurns;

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

  /**
   * Opens one stream of {@link SERVER_STREAMS} on a target, for the server's own live-event
   * journal, and the only way any part of the server opens a backend subscription. Authorizes it
   * as the server's principal at the `observe` tier (the operator's target allow-list and deny
   * patterns apply, and so do the parameter rules), records the decision before dialling, routes
   * it and subscribes. When the subscription ends (Orca ended it, it failed, or it was closed), one
   * more record says why. Never records an event's content. Never rejects.
   *
   * @param request - The stream's name, the target, the transport and the event sink.
   * @returns `opened` with the handle, `refused` with the decision, or `failed` with the error.
   */
  openServerSubscription(request: ServerSubscriptionRequest): Promise<ServerSubscriptionOpening>;

  /**
   * Decides whether a caller may receive the events of one stream of {@link SERVER_STREAMS} on one
   * target, from the journal, as `authorize` decides a call: target allow-list, deny patterns,
   * parameter rules and the tier matrix, for the stream's address. The stream's streaming nature is
   * not held against it here, because the caller never calls it. Calls no backend; records a denial.
   *
   * @param query - Caller, transport, origin, target and stream.
   * @returns The decision.
   */
  authorizeStreamRead(query: StreamReadQuery): Promise<PolicyDecision>;

  /**
   * Records one allowed read of the journal: who, which targets and streams, and how many events.
   * The read returns nothing until this resolves: a read hands the caller what the server
   * collected, so, like an allowed call whose decision cannot be recorded, a read the audit log
   * cannot record is refused. (A denial's record stays quiet, as it does for a call.)
   *
   * @param record - The read.
   * @throws AuditUnavailableError when the audit log cannot record it; the read must then return
   *   no event, status or notification, and no cursor.
   */
  recordStreamRead(record: StreamReadRecord): Promise<void>;
}
