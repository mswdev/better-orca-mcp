import {
  type RefusedValueRule,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SUBSCRIPTION_ENDING_METHODS,
  RPC_TOOL_ONLY_METHODS,
  RPC_UNCLASSIFIED_REFUSED_NAMES,
  type SelectorValueRule,
  type ToolOnlyMethod,
} from "../_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { findParameterReach } from "../_shared/rpc-parameters/parameter-reach.js";
import {
  PATH_SCOPES,
  type PathScopeName,
  type RpcParameterReach,
} from "../_shared/rpc-parameters/reach-row.js";
import type { BackendHandling } from "../backend-handling.js";
import type { RpcMethodEntry } from "../catalog-entry.js";
import { formatOperationAddress } from "../operation.js";
import { fencedOrchestrationNotesOf } from "./fenced-orchestration-methods.js";
import {
  CHECKED_IN_SOURCES,
  type DescriptionSources,
  isCurated,
  type OperationDescription,
} from "./operation-description.js";
import type { OperationNote } from "./operation-notes.js";
import { valueShapeNotesOf } from "./value-shape-notes.js";

/**
 * What the gate refuses on every runtime method's call, in words (`findRpcRefusals` in
 * `src/policy/engine/rpc-check.ts`, which reads the same rules).
 */
const EVERY_METHOD_REFUSALS: readonly string[] = [
  "a top-level parameter the method does not declare",
  "a parameter named like a caller identity, at any depth (`callerX`, `senderPaneKey`, `terminalPaneKey`, `botToken`, `launchToken`, `…compatibilityEvidence`)",
  "a `runtime:<id>` value under any key named like a host or connection, at any depth: it names another Orca runtime",
];

/**
 * What the gate also refuses on a method with no class (`findUnclassifiedNames` in
 * `src/policy/engine/rpc-check.ts`), which has no reach rows to say where a parameter reaches.
 */
const UNCLASSIFIED_REFUSAL =
  "while the method has no class: a parameter at any depth named for another machine, runtime, environment, address or pairing (`environmentId`, `hostId`, `…RuntimeId`, `…Url`, `address`, `on`, …) or for a caller (`callerX`, `…PaneKey`, `from`, `terminalHandle`)";

/** Why a streaming method is refused: the gate and the backend serve single answers only. */
const STREAMING_REFUSAL = "every call: it streams, and this server answers single calls only";

/** Why a method that ends a subscription is refused. */
const SUBSCRIPTION_REFUSAL =
  "every call: it ends a subscription, and this server manages its own subscriptions";

/** What the gate and the native backend do with one parameter, by its property path. */
export interface MethodParameterNote {
  /** The parameter's property path: `.` between names, `[]` after a list, `{}` after a map. */
  readonly parameter: string;
  /** What the server does with it, or what it reaches on the target, one line each. */
  readonly notes: readonly string[];
}

/**
 * How the gate and the native backend treat one runtime method, from the rules in
 * `src/catalog/_shared/rpc-backend-handling.ts`: the methods refused outright, the parameters and
 * values refused, and the parameters the server sets. No method is `self`, so none is refused on
 * a paired target for that.
 *
 * @param method - The method's catalog entry.
 * @param isClassified - Whether the method has a class; one with none has more parameters refused.
 * @returns Its handling, in the words `orca_describe` shows.
 */
export function describeMethodHandling(
  method: RpcMethodEntry,
  isClassified: boolean,
): BackendHandling {
  const refusedMethod = RPC_REFUSED_METHODS[method.name];
  const whole = method.streaming ? [STREAMING_REFUSAL] : [];
  if (Object.hasOwn(RPC_SUBSCRIPTION_ENDING_METHODS, method.name)) {
    whole.push(SUBSCRIPTION_REFUSAL);
  }
  if (refusedMethod !== undefined) {
    whole.push(`every call: ${refusedMethod}`);
  }
  const refusedParameters = parameterNotesOf(method.name).flatMap((row) =>
    row.notes
      .filter((note) => note.startsWith(REFUSED))
      .map((note) => `\`${row.parameter}\` ${note}`),
  );
  return {
    alwaysRefused: whole.length > 0,
    refusedOnPairedTargets: false,
    refusedArguments: [
      ...whole,
      ...toolOnlyRefusalsOf(method.name),
      ...refusedParameters,
      ...EVERY_METHOD_REFUSALS,
      ...(isClassified ? [] : unclassifiedRefusalsOf(method.name)),
    ],
    addedFlags: RPC_BACKEND_SET_PARAMETERS.filter((row) => row.method === method.name).map(
      (row) => `\`${row.parameter}\` = ${JSON.stringify(row.value)}: ${row.reason}`,
    ),
  };
}

/** The tool that alone may call a method, when one does ({@link RPC_TOOL_ONLY_METHODS}). */
function toolOnlyMethodOf(name: string): ToolOnlyMethod | undefined {
  return Object.hasOwn(RPC_TOOL_ONLY_METHODS, name) ? RPC_TOOL_ONLY_METHODS[name] : undefined;
}

/** The refusal of a method one tool alone may call, to every other tool. */
function toolOnlyRefusalsOf(name: string): string[] {
  const only = toolOnlyMethodOf(name);
  return only === undefined ? [] : [`every call from a tool other than ${only.tool}`];
}

/**
 * The note that tells a client which tool to call instead, on a method one tool alone may call.
 *
 * @param name - The method name.
 * @returns The note, or none.
 */
function toolOnlyNotesOf(name: string): OperationNote[] {
  const only = toolOnlyMethodOf(name);
  if (only === undefined) {
    return [];
  }
  const text = `Only ${only.tool} may call this method: ${only.reason}. The policy gate refuses it to every other tool, orca_run_write and orca_execute included, in every tier. Call ${only.tool} instead.`;
  return [{ text, source: only.source }];
}

/** The refusals that apply while a method has no class, including the names listed for it. */
function unclassifiedRefusalsOf(name: string): string[] {
  return describeUnclassifiedRefusals(RPC_UNCLASSIFIED_REFUSED_NAMES[name]?.names ?? []);
}

/**
 * The refusals for a method with no class: the names the shared patterns match, then each name
 * listed for the method. Every method has a class at the pin, so the list is empty there; a method a
 * later release adds may get one.
 *
 * @param listedNames - The names listed for the method in `RPC_UNCLASSIFIED_REFUSED_NAMES`.
 * @returns One note per refusal, the pattern refusal first.
 */
export function describeUnclassifiedRefusals(listedNames: readonly string[]): string[] {
  const listed = listedNames.map(
    (parameter) =>
      `\`${parameter}\` at any depth, while the method has no class: its handler reads it as a caller or another runtime`,
  );
  return [UNCLASSIFIED_REFUSAL, ...listed];
}

/** The first word of a note on a parameter the server refuses. */
const REFUSED = "refused";

/**
 * The notes on one method's parameters: what the server refuses or sets, then what each reaches on
 * the target, one entry per property path, in path order.
 *
 * @param name - The method name, such as `git.diff`.
 * @returns The parameters with notes; empty for a method none is recorded for.
 */
export function parameterNotesOf(name: string): MethodParameterNote[] {
  const notes = new Map<string, string[]>();
  const add = (parameter: string, note: string) =>
    notes.set(parameter, [...(notes.get(parameter) ?? []), note]);
  for (const rule of RPC_SELECTOR_VALUE_RULES.filter((row) => row.method === name)) {
    add(rule.parameter, selectorNote(rule));
  }
  for (const row of RPC_REFUSED_PARAMETERS.filter((entry) => entry.method === name)) {
    add(row.parameter, `${REFUSED}: ${row.reason}`);
  }
  for (const rule of RPC_REFUSED_VALUES.filter((row) => row.method === name)) {
    add(rule.parameter, `${REFUSED} when ${refusedValuesWords(rule)}: ${rule.reason}`);
  }
  for (const row of RPC_BACKEND_SET_PARAMETERS.filter((entry) => entry.method === name)) {
    add(
      row.parameter,
      row.refusedFromCaller ? `${REFUSED}: set by this server` : "set by this server",
    );
  }
  for (const row of findParameterReach(name)) {
    add(row.parameter, reachNote(row));
  }
  return [...notes.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([parameter, lines]) => ({ parameter, notes: lines }));
}

/** A selector's note: refused when it can name another runtime, allowed otherwise. */
function selectorNote(rule: SelectorValueRule): string {
  if (rule.values === "every-value") {
    return `${REFUSED}: it ${rule.reason}`;
  }
  if (rule.values === "runtime-host-id") {
    return `${REFUSED} when it is \`runtime:<id>\`: it ${rule.reason}`;
  }
  return `allowed: it ${rule.reason}`;
}

/** The values a rule refuses, in words. */
function refusedValuesWords(rule: RefusedValueRule): string {
  const values = rule.values.map((value) => (value === "" ? "empty" : `\`${value}\``)).join(", ");
  return rule.match === "whole" ? `it is ${values}` : `it holds ${values} anywhere`;
}

/** One reach row's note: what the parameter reaches on the target. */
function reachNote(row: RpcParameterReach): string {
  switch (row.kind) {
    case "caller":
      return `${REFUSED}: it says who the caller is`;
    case "secret":
      return "a secret: removed from the answer and errors, never recorded";
    case "path":
      // `pathReach` gives every path row a scope.
      return `a path on the target, ${row.access}: ${PATH_SCOPES[row.scope as PathScopeName].description}`;
    case "switch":
      return `raises the class to ${row.raisesTo}: ${row.detail}`;
    default:
      return `${row.kind}: ${row.detail}`;
  }
}

/** A runtime method's description: an operation's, with the method's own entry and reach. */
export interface MethodDescription extends OperationDescription {
  /** The runtime method's catalog entry, with its parameters. */
  readonly method: RpcMethodEntry;
  /**
   * What the method's parameters reach: selectors, paths, secrets, commands, callers and the
   * switches that raise its class. Empty for a method with none recorded.
   */
  readonly parameterReach: readonly RpcParameterReach[];
  /** What the server does with each parameter, and what it reaches, in words. */
  readonly parameterNotes: readonly MethodParameterNote[];
}

/**
 * Describes a runtime method: its class and reason, its catalog entry with its parameters, what
 * its parameters reach, and how the native backend treats it. Kept apart from
 * `describeOperation` so that only a caller that describes methods loads the runtime-method
 * catalog.
 *
 * @param name - The method name, such as `git.diff`, without the `rpc:` prefix.
 * @param sources - The classification table, curated list and, optionally, the runtime-method
 *   catalog to read; the checked-in ones by default.
 * @returns The description, or undefined for a name the runtime-method catalog lacks.
 * @example
 * describeMethod("git.diff")?.parameterReach;
 */
export function describeMethod(
  name: string,
  sources: DescriptionSources = CHECKED_IN_SOURCES,
): MethodDescription | undefined {
  const method = (sources.rpcCatalog ?? getRpcCatalog()).findMethod(name);
  if (method === undefined) {
    return undefined;
  }
  const canonical = formatOperationAddress({ surface: "rpc", name });
  const row = sources.table.find((candidate) => candidate.operation === canonical);
  return {
    address: canonical,
    requested: canonical,
    operationClass: row?.operationClass,
    classReason: row?.reason,
    argumentRule: row?.argumentRule,
    curated: isCurated(sources, canonical),
    command: undefined,
    preParserEntryPoint: undefined,
    backend: describeMethodHandling(method, row !== undefined),
    localPathFlags: [],
    notes: [
      ...toolOnlyNotesOf(method.name),
      ...fencedOrchestrationNotesOf(method.name),
      ...valueShapeNotesOf(method.name),
    ],
    method,
    parameterReach: findParameterReach(method.name),
    parameterNotes: parameterNotesOf(method.name),
  };
}
