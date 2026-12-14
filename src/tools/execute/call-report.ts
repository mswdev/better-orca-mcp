/**
 * One host call as `orca_execute` reports it: the engine's record, with the facts the host noted
 * (target, operation, class, decision, reason, Orca's code) lifted out and checked, and the
 * script's arguments cleared of secrets at the strict level, as the audit log clears them. Times
 * are whole milliseconds.
 */
import { OPERATION_CLASSES, type OperationClass } from "../../catalog/operation.js";
import { toErrorMessage } from "../../policy/access/untrusted-text.js";
import { POLICY_DENIAL_REASONS, type PolicyDenialReason } from "../../policy/gate.js";
import { redactValue } from "../../redaction.js";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import type { HostCallNote } from "../../sandbox/host.js";
import type { ExecuteCall } from "./execute-schema.js";

/** The decisions a note may name. */
const DECISIONS = ["allowed", "denied"] as const;

/** A note's text field, when it holds one. */
function noteText(note: HostCallNote | undefined, key: string): string | undefined {
  const value = note?.[key];
  return typeof value === "string" ? value : undefined;
}

/** A note's field, when it holds one of the values given. */
function noteChoice<Choice extends string>(
  note: HostCallNote | undefined,
  key: string,
  choices: readonly Choice[],
): Choice | undefined {
  const value = noteText(note, key);
  return choices.find((choice) => choice === value);
}

/** The fields of a note, each only when present. */
function noteFields(note: HostCallNote | undefined): Partial<ExecuteCall> {
  const fields = {
    target: noteText(note, "target"),
    operation: noteText(note, "operation"),
    operationClass: noteChoice<OperationClass>(note, "operationClass", OPERATION_CLASSES),
    decision: noteChoice(note, "decision", DECISIONS),
    reason: noteChoice<PolicyDenialReason>(note, "reason", POLICY_DENIAL_REASONS),
    orcaCode: noteText(note, "orcaCode"),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/**
 * One call for the tool's output.
 *
 * @param record - The engine's record of the call.
 * @returns The call. A call still running has no note, so it names no target, class or decision
 *   of its own: what it asked for is in its arguments.
 */
export function toExecuteCall(record: HostCallRecord): ExecuteCall {
  return {
    sequence: record.sequence,
    function: record.function,
    status: record.status,
    ...noteFields(record.note),
    ...(record.error === undefined
      ? {}
      : { error: { code: record.error.code, message: toErrorMessage(record.error.message) } }),
    startedAfterMs: Math.round(record.startedAfterMs),
    ...(record.durationMs === undefined ? {} : { durationMs: Math.round(record.durationMs) }),
    ...(record.arguments === undefined
      ? {}
      : { untrusted: { arguments: redactValue(record.arguments) as unknown[] } }),
  };
}
