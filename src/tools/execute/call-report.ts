/**
 * One host call as `orca_execute` reports it: the engine's record, with the facts the host noted
 * (target, operation, class, decision, reason, Orca's code) lifted out and checked, and the
 * script's arguments cleared of secrets at the strict level, as the audit log clears them: a
 * runtime method's parameters reduced to their names, and a command's secret flag values replaced
 * by the marker, as the audit record keeps them. Times are whole milliseconds.
 */
import type { CatalogCliArguments } from "../../catalog/arguments/argument-validation.js";
import { maskSecretArguments } from "../../catalog/arguments/secret-arguments.js";
import { OPERATION_CLASSES, type OperationClass } from "../../catalog/operation.js";
import { type ErrorText, toErrorText } from "../../policy/access/untrusted-text.js";
import { RPC_VALUE_NOT_RECORDED } from "../../policy/engine/policy-gate.js";
import { POLICY_DENIAL_REASONS, type PolicyDenialReason } from "../../policy/gate.js";
import { REDACTED, redactValue } from "../../redaction.js";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import type { HostCallNote } from "../../sandbox/host.js";
import type { JsonValue } from "../../sandbox/json-data.js";
import type { ExecuteCall } from "./execute-schema.js";

/** The decisions a note may name. */
const DECISIONS = ["allowed", "denied"] as const;
/** Where `orca.run(target, operation, args)` holds its operation. */
const RUN_OPERATION_INDEX = 1;
/** Where `orca.run(target, operation, args)` holds its arguments object. */
export const RUN_ARGUMENTS_INDEX = 2;
/** How a command's operation starts. */
const CLI_OPERATION_PREFIX = "cli:";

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
      : { error: { code: record.error.code, ...callErrorText(record.error) } }),
    startedAfterMs: Math.round(record.startedAfterMs),
    ...(record.durationMs === undefined ? {} : { durationMs: Math.round(record.durationMs) }),
    ...(record.arguments === undefined
      ? {}
      : { untrusted: { arguments: reportedArguments(record, record.arguments) } }),
  };
}

/**
 * The script's arguments as the report shows them: redacted, with a command's secret flag values
 * and a method's parameter values left out.
 */
function reportedArguments(record: HostCallRecord, args: readonly JsonValue[]): unknown[] {
  const redacted = redactValue(argumentsToRedact(record, args)) as unknown[];
  if (record.function !== "run") {
    return redacted;
  }
  return redacted.map((value, index) =>
    index === RUN_ARGUMENTS_INDEX ? withParameterNamesOnly(value) : value,
  );
}

/**
 * What the report gives the redactor of a call's arguments: an `orca.run` call's with a command's
 * secret flag values masked, any other call's as they are.
 *
 * @param record - The engine's record of the call.
 * @param args - The call's arguments.
 * @returns The arguments the strict redaction reads.
 */
export function argumentsToRedact(
  record: HostCallRecord,
  args: readonly JsonValue[],
): readonly JsonValue[] {
  if (record.function !== "run") {
    return args;
  }
  const operation = args[RUN_OPERATION_INDEX];
  return args.map((value, index) =>
    index === RUN_ARGUMENTS_INDEX ? withSecretFlagsMasked(operation, value) : value,
  );
}

/**
 * An `orca.run` arguments object for a command with the secret part of each secret flag's value
 * replaced by the marker, by the masker the audit record uses. Positionals or flags that are not
 * text (the call was refused before it ran) are replaced whole, since no reading can say which of
 * their values is secret.
 */
function withSecretFlagsMasked(operation: JsonValue | undefined, value: JsonValue): JsonValue {
  const isCommand = typeof operation === "string" && operation.startsWith(CLI_OPERATION_PREFIX);
  if (!isCommand || !isObject(value)) {
    return value;
  }
  const args = readCommandArguments(value);
  const command = operation.slice(CLI_OPERATION_PREFIX.length);
  const masked =
    args === undefined
      ? { positionals: REDACTED, flags: REDACTED }
      : maskSecretArguments({ command, args }, REDACTED);
  return {
    ...value,
    ...("positionals" in value ? { positionals: masked.positionals } : {}),
    ...("flags" in value ? { flags: masked.flags } : {}),
  } as JsonValue;
}

/** A command's positionals and flags, when every one is text of the shape a command takes. */
function readCommandArguments(value: Record<string, JsonValue>): CatalogCliArguments | undefined {
  const positionals = value.positionals ?? [];
  const flags = value.flags ?? {};
  if (!isTextList(positionals) || !isObject(flags) || !Object.values(flags).every(isFlagValue)) {
    return undefined;
  }
  return { positionals, flags: flags as CatalogCliArguments["flags"] };
}

/** True for a flag's value: `true`, text, or a list of text. */
function isFlagValue(value: JsonValue): boolean {
  return value === true || typeof value === "string" || isTextList(value);
}

/** True for a list of text. */
function isTextList(value: JsonValue): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/**
 * An `orca.run` arguments object with each parameter's value replaced by a marker.
 *
 * @param value - The call's arguments object, or anything else, which is returned as it is.
 * @returns The object with its `params` reduced to their names.
 */
export function withParameterNamesOnly(value: unknown): unknown {
  const params = isObject(value) ? value.params : undefined;
  if (!isObject(value) || !isObject(params)) {
    return value;
  }
  const names = Object.keys(params).map((name) => [name, RPC_VALUE_NOT_RECORDED]);
  return { ...value, params: Object.fromEntries(names) };
}

/** True for a plain JSON object. */
function isObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A call's error text: the host's words, and the target's own explanation apart from them. */
function callErrorText(error: NonNullable<HostCallRecord["error"]>): ErrorText {
  return toErrorText(error.message, error.untrusted?.message);
}
