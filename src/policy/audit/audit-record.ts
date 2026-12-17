import { type FieldSplits, redactFieldByField } from "../../redaction.js";
import type {
  AuditDecisionEvent,
  AuditEvent,
  AuditOutcomeEvent,
  AuditPageReadEvent,
  AuditStreamReadEvent,
  AuditSubscriptionEvent,
} from "../audit-event.js";
import type { AuthContext } from "../auth-context.js";
import { type PolicyDecision, SERVER_PRINCIPAL_ID, SERVER_STREAMS } from "../gate.js";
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
 *
 * The server's own subscriptions write `subscription` records instead: `time`, `event`,
 * `subscriptionId`, `client` (the server itself: `id` `better-orca-mcp`, `scheme` `server`),
 * `origin` (`server`), `target`, `operation` and `phase` (`opening`, `refused`, `failed` or
 * `ended`), with `class` and `decision` (and `reason` when refused) for the first two, `endedBy`
 * for `ended`, and `errorCode` for a failure. A read of the journal writes a `stream_read` record:
 * `time`, `event`, `readId`, `client`, `tool`, `origin` and `reads`, one entry per target and
 * stream read with its `operation` and `events` (how many). Neither ever holds an event's content.
 *
 * A read of a page of a long answer writes a `page_read` record: `time`, `event`, `readId`,
 * `client`, `tool`, `origin` and `result` (`returned`, `denied` or `unknown_cursor`). A read of a
 * kept remainder adds the call's `callId`, `target`, `operation` and `class`; `denied` adds
 * `reason`, and `returned` adds `pageBytes` and `last`. It never holds the cursor or the page.
 */
export type AuditRecord = Readonly<Record<string, unknown>>;

/**
 * Turns an event into its audit record. Every field goes through the shared redactor at its strict
 * level, because the client name and the arguments come from the client, and prompts or terminal
 * input can hold secrets. Containers are bounded before redaction and strings after it.
 *
 * Each field is redacted as its own call (`redactFieldByField`), and each argument too, so an
 * argument over the redactor's budget withholds only itself: what this server wrote about the call
 * stays in the record.
 *
 * @param event - The event, with raw arguments.
 * @returns The record, safe to write anywhere.
 * @throws RangeError when the event's time is not a valid date.
 */
export function buildAuditRecord(event: AuditEvent): AuditRecord {
  const bounded = limitStructure(rawFields(event)) as Record<string, unknown>;
  return limitStrings(redactFieldByField(bounded, RECORD_SPLITS)) as AuditRecord;
}

/**
 * A record's arguments are redacted one by one: a CLI call's positionals (as one list, since they
 * are rows of one command line), its execution host and each of its flags; an RPC call's each
 * parameter.
 */
const RECORD_SPLITS: FieldSplits = new Map([
  [
    "args",
    new Map([
      ["flags", new Map()],
      ["params", new Map()],
    ]),
  ],
]);

/** The record's fields, before bounding and redaction. */
function rawFields(event: AuditEvent): Record<string, unknown> {
  switch (event.kind) {
    case "decision":
      return { ...commonFields(event), ...decisionFields(event) };
    case "outcome":
      return { ...commonFields(event), ...outcomeFields(event) };
    case "subscription":
      return subscriptionFields(event);
    case "stream_read":
      return streamReadFields(event);
    case "page_read":
      return pageReadFields(event);
  }
}

/** Fields every record of a client's call has. */
function commonFields(event: AuditDecisionEvent | AuditOutcomeEvent): Record<string, unknown> {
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

/** How the server's own principal appears as a record's client. */
const SERVER_CLIENT = { id: SERVER_PRINCIPAL_ID, scheme: "server" } as const;

/** One step in the life of one of the server's own subscriptions. */
function subscriptionFields(event: AuditSubscriptionEvent): Record<string, unknown> {
  return {
    time: new Date(event.time).toISOString(),
    event: event.kind,
    subscriptionId: event.subscriptionId,
    client: SERVER_CLIENT,
    origin: "server",
    target: event.target,
    operation: `${event.operation.surface}:${event.operation.name}`,
    phase: event.phase,
    ...(event.decision === undefined ? {} : subscriptionDecisionFields(event.decision)),
    ...(event.endedBy === undefined ? {} : { endedBy: event.endedBy }),
    ...(event.errorCode === undefined ? {} : { errorCode: event.errorCode }),
  };
}

/** The class and the decision on opening a subscription, and why it was refused. */
function subscriptionDecisionFields(decision: PolicyDecision): Record<string, unknown> {
  return {
    class: decision.operationClass ?? null,
    decision: decision.allowed ? "allowed" : "denied",
    ...(decision.allowed ? {} : { reason: decision.reason }),
  };
}

/** One read of the journal: who, and how many events each target and stream gave. */
function streamReadFields(event: AuditStreamReadEvent): Record<string, unknown> {
  return {
    time: new Date(event.time).toISOString(),
    event: event.kind,
    readId: event.readId,
    client: clientFields(event.auth),
    tool: event.tool,
    origin: event.origin,
    reads: event.reads.map((read) => {
      const { operation } = SERVER_STREAMS[read.stream];
      const address = `${operation.surface}:${operation.name}`;
      return { target: read.target, operation: address, events: read.eventCount };
    }),
  };
}

/** One page read: who, the call whose answer it showed, and what came of it. */
function pageReadFields(event: AuditPageReadEvent): Record<string, unknown> {
  const { call } = event;
  return {
    time: new Date(event.time).toISOString(),
    event: event.kind,
    readId: event.readId,
    client: clientFields(event.auth),
    tool: event.tool,
    origin: event.origin,
    result: event.outcome,
    ...(call === undefined
      ? {}
      : {
          callId: call.callId,
          target: call.target,
          operation: `${call.operation.surface}:${call.operation.name}`,
          class: call.operationClass ?? null,
        }),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.pageBytes === undefined ? {} : { pageBytes: event.pageBytes, last: event.isLast }),
  };
}
