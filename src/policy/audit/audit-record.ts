import { redactValue } from "../../redaction.js";
import type { AuditDecisionEvent, AuditEvent, AuditOutcomeEvent } from "../audit-event.js";
import type { AuthContext } from "../auth-context.js";
import { limitStrings, limitStructure } from "./bounded-value.js";

/**
 * One audit record: a plain JSON object, redacted at the strict level and bounded. Field names
 * avoid credential words, so the logger's own redaction leaves the record as it is.
 *
 * Every record has `time` (ISO 8601), `event` (`decision` or `outcome`), `callId`, `client`
 * (`id`, `scheme`, and `name` when the client reported one), `tool`, `origin`, `target`,
 * `operation` and `class` (`null` when unclassified). A decision adds `decision` (`allowed` or
 * `denied`), `reason` (denied) or `confirmedByHuman` (allowed), and `args` when the decision had
 * them (a denial at a pre-check may come before the arguments are known). An outcome adds
 * `outcome` (`succeeded` or `failed`), `durationMs` and, when it failed, `errorCode`.
 */
export type AuditRecord = Readonly<Record<string, unknown>>;

/**
 * Turns an event into its audit record. The whole record goes through the shared redactor at its
 * strict level, because the client name and the arguments come from the client, and prompts or
 * terminal input can hold secrets. Containers are bounded before redaction and strings after it.
 *
 * @param event - The event, with raw arguments.
 * @returns The record, safe to write anywhere.
 * @throws RangeError when the event's time is not a valid date.
 */
export function buildAuditRecord(event: AuditEvent): AuditRecord {
  const raw = {
    ...commonFields(event),
    ...(event.kind === "decision" ? decisionFields(event) : outcomeFields(event)),
  };
  return limitStrings(redactValue(limitStructure(raw))) as AuditRecord;
}

/** Fields every record has. */
function commonFields(event: AuditEvent): Record<string, unknown> {
  const { call } = event;
  return {
    time: new Date(event.time).toISOString(),
    event: event.kind,
    callId: call.callId,
    client: clientFields(call.auth),
    tool: call.tool,
    origin: call.origin,
    target: call.target,
    operation: `${call.operation.surface}:${call.operation.name}`,
  };
}

/** The caller, without its tier (the decision already reflects it). */
function clientFields(auth: AuthContext): Record<string, unknown> {
  return {
    id: auth.clientId,
    scheme: auth.scheme,
    ...(auth.clientName === undefined ? {} : { name: auth.clientName }),
  };
}

/** What the gate decided, and the arguments it decided on. */
function decisionFields(event: AuditDecisionEvent): Record<string, unknown> {
  const { decision } = event;
  return {
    class: decision.operationClass ?? null,
    decision: decision.allowed ? "allowed" : "denied",
    ...(decision.allowed
      ? { confirmedByHuman: decision.confirmedByHuman }
      : { reason: decision.reason }),
    args: event.args,
  };
}

/** How the call ended. */
function outcomeFields(event: AuditOutcomeEvent): Record<string, unknown> {
  return {
    class: event.operationClass ?? null,
    outcome: event.outcome,
    durationMs: event.durationMs,
    ...(event.errorCode === undefined ? {} : { errorCode: event.errorCode }),
  };
}
