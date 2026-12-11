import type { OrcaBackendErrorCode } from "../backend/errors.js";
import type { BackendArgs } from "../backend/request.js";
import type { OperationAddress, OperationClass } from "../catalog/operation.js";
import type { TargetName } from "../fleet/target.js";
import type { AuthContext } from "./auth-context.js";
import type { PolicyDecision, RequestOrigin } from "./gate.js";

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

/** One event for the audit log. */
export type AuditEvent = AuditDecisionEvent | AuditOutcomeEvent;

/** Where the gate sends audit events. */
export interface AuditSink {
  /**
   * Records one event.
   *
   * @param event - The event, with raw arguments.
   * @returns Resolves once the record reached at least one destination.
   * @throws Error when no destination took the record. The gate then refuses to run a call
   *   whose decision could not be recorded.
   */
  record(event: AuditEvent): Promise<void>;
}
