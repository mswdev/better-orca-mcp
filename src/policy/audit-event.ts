import type { OrcaBackendErrorCode } from "../backend/errors.js";
import type { BackendArgs } from "../backend/request.js";
import type { OperationAddress, OperationClass } from "../catalog/operation.js";
import type { TargetName } from "../fleet/target.js";
import type { AuthContext } from "./auth-context.js";
import type { PolicyDecision, PolicyDenialReason, RequestOrigin, StreamReadCount } from "./gate.js";

/**
 * What the policy gate tells the audit log. The gate reports events as they happen; the audit
 * log turns each into one redacted, bounded JSON line. Orca logs connections only, so these lines
 * are the only per-action record.
 */

/** Who asked for one call and what it was. The same for every event of the call. */
export interface AuditedCall {
  /** Ties the decision and the outcome of one call together. */
  readonly callId: string;
  /** The caller, as the transport established it. */
  readonly auth: AuthContext;
  /** The MCP tool, resource or prompt the call was made for. */
  readonly tool: string;
  /** Which part of the server asked. */
  readonly origin: RequestOrigin;
  /** Where the operation would run. */
  readonly target: TargetName;
  /** What would run. */
  readonly operation: OperationAddress;
}

/** The gate decided whether a call may run. */
export interface AuditDecisionEvent {
  readonly kind: "decision";
  /** When the decision was made, in milliseconds since the epoch. */
  readonly time: number;
  readonly call: AuditedCall;
  /** The decision, including the denial reason. */
  readonly decision: PolicyDecision;
  /**
   * The call's arguments, raw: the audit log redacts and bounds them before writing. Absent for a
   * denial made before the call's arguments were known (`PolicyGate.authorize` without them).
   */
  readonly args?: BackendArgs;
}

/** A call finished, or failed before the gate could decide. */
export interface AuditOutcomeEvent {
  readonly kind: "outcome";
  /** When the call finished, in milliseconds since the epoch. */
  readonly time: number;
  readonly call: AuditedCall;
  /** The operation's class, when the gate decided and it has one. */
  readonly operationClass?: OperationClass;
  /** Whether Orca answered successfully. */
  readonly outcome: "succeeded" | "failed";
  /** Wall time from routing to the backend's answer, in milliseconds; 0 when no backend ran. */
  readonly durationMs: number;
  /** Why it failed, when it failed. */
  readonly errorCode?: OrcaBackendErrorCode;
}

/**
 * Where one of the server's own subscriptions is in its life:
 * - `opening`: the gate allowed it and is about to dial (the decision is recorded first);
 * - `refused`: the gate refused it, and nothing was dialled;
 * - `failed`: it could not be opened;
 * - `ended`: it had opened and now ended, for the reason in `endedBy`.
 */
export type SubscriptionPhase = "opening" | "refused" | "failed" | "ended";

/** Why an opened subscription ended: closed by this server, ended by Orca, or failed. */
export type SubscriptionEnding = "closed" | "orca_ended" | "failed";

/** A step in the life of one of the server's own subscriptions. Never holds an event's content. */
export interface AuditSubscriptionEvent {
  readonly kind: "subscription";
  /** When it happened, in milliseconds since the epoch. */
  readonly time: number;
  /** Ties the records of one subscription together. */
  readonly subscriptionId: string;
  /** Where the stream runs. */
  readonly target: TargetName;
  /** The streaming method. */
  readonly operation: OperationAddress;
  readonly phase: SubscriptionPhase;
  /** The gate's decision, for `opening` and `refused`. */
  readonly decision?: PolicyDecision;
  /** For `ended`: why. */
  readonly endedBy?: SubscriptionEnding;
  /** For `failed`, or an `ended` by a failure: the error's code. */
  readonly errorCode?: OrcaBackendErrorCode;
}

/** A caller read events from the server's journal. Holds counts, never an event's content. */
export interface AuditStreamReadEvent {
  readonly kind: "stream_read";
  /** When the read was answered, in milliseconds since the epoch. */
  readonly time: number;
  /** Identifies this read. */
  readonly readId: string;
  /** The caller, as the transport established it. */
  readonly auth: AuthContext;
  /** The MCP tool or resource the read was made for. */
  readonly tool: string;
  /** Which part of the server asked. */
  readonly origin: RequestOrigin;
  /** Every target and stream read, with how many events each gave. */
  readonly reads: readonly StreamReadCount[];
}

/**
 * What a page read came to: `returned` (a page was shown), `denied` (the policy refused it) or
 * `unknown_cursor` (nothing is kept for this client under that cursor, target and operation).
 */
export type PageReadOutcome = "returned" | "denied" | "unknown_cursor";

/**
 * A caller read, or tried to read, the next page of a long answer kept for it. Never holds the
 * cursor or the page's text. A read of an unknown cursor names neither the target nor the
 * operation: they are only what the caller typed, and name no call.
 */
export interface AuditPageReadEvent {
  readonly kind: "page_read";
  /** When the read was answered, in milliseconds since the epoch. */
  readonly time: number;
  /** Identifies this read. */
  readonly readId: string;
  /** The caller, as the transport established it. */
  readonly auth: AuthContext;
  /** The MCP tool the read was made for. */
  readonly tool: string;
  /** Which part of the server asked. */
  readonly origin: RequestOrigin;
  readonly outcome: PageReadOutcome;
  /** The call whose answer the page shows, for a read of a kept remainder. */
  readonly call?: {
    /** The call's id, as its decision and outcome records give it. */
    readonly callId: string;
    readonly target: TargetName;
    readonly operation: OperationAddress;
    readonly operationClass: OperationClass | undefined;
  };
  /** For `denied`: why. */
  readonly reason?: PolicyDenialReason;
  /** For `returned`: the page's UTF-8 bytes of the answer. */
  readonly pageBytes?: number;
  /** For `returned`: true when no more of the answer is kept. */
  readonly isLast?: boolean;
}

/** One event for the audit log: a call's, a server subscription's, or a read of the journal or a page. */
export type AuditEvent =
  | AuditDecisionEvent
  | AuditOutcomeEvent
  | AuditSubscriptionEvent
  | AuditStreamReadEvent
  | AuditPageReadEvent;

/** One event of a call made for a client: its decision, or its outcome. */
export type AuditCallEvent = AuditDecisionEvent | AuditOutcomeEvent;

/**
 * True for the event of a call made for a client, which names the call it belongs to.
 *
 * @param event - Any audit event.
 * @returns Whether it is a decision or an outcome.
 */
export function isCallEvent(event: AuditEvent): event is AuditCallEvent {
  return event.kind === "decision" || event.kind === "outcome";
}

/** Where the gate sends audit events. */
export interface AuditSink {
  /**
   * Records one event.
   *
   * @param event - The event, with raw arguments.
   * @returns Resolves once the record reached at least one destination.
   * @throws Error when no destination took the record, or when the record gates an action (an
   *   allowed call's decision, a subscription's opening, a read of the journal) and a destination
   *   that must keep it could not: with a data directory, the audit file. The gate then refuses
   *   the call, the subscription or the read.
   */
  record(event: AuditEvent): Promise<void>;
}
