import {
  isRefusedValue,
  type RefusedValueRule,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_HOST_KEY_PATTERN,
  RPC_IDENTITY_NAME_EXCEPTIONS,
  RPC_IDENTITY_NAME_PATTERN,
  RPC_REFUSED_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_RUNTIME_HOST_ID_PATTERN,
  RPC_SELECTOR_VALUE_RULES,
  type SelectorValueRule,
} from "./rpc-backend-handling.js";
import { keysIn, pathSegments, stringsIn, valuesAtPath } from "./rpc-parameter-walk.js";
import { findMisshapenValues } from "./rpc-value-shapes.js";

/**
 * The refusals of a runtime method's parameters that the policy gate's `rpc:` check and the native
 * backend's pins share, so the two lines refuse the same parameters with the same code: the paths
 * refused from a caller, keys that claim a caller identity, selectors and host keys that name
 * another runtime, refused values and values of the wrong shape. What only the gate checks (names a
 * method does not declare, and the names refused while a method has no class) stays in the gate.
 */

/** One parameter refused, named by its path or its key and never by its value. */
export interface ParameterRefusal {
  /** The parameter's path in reach-table syntax, or the name of a key at any depth. */
  readonly parameter: string;
  /** Why, in words a client can act on; it never repeats a value. */
  readonly reason: string;
  /** The gate's sentence: the parameter, then why. */
  readonly sentence: string;
}

/** One call's parameters, with what the reach table says names the caller on its method. */
export interface ParameterRefusalRequest {
  /** The method name. */
  readonly method: string;
  /** The call's parameters, as one plain JSON object no deeper than the gate reads. */
  readonly params: Readonly<Record<string, unknown>>;
  /** The paths the reach table marks as naming the caller on this method (`findCallerParameterPaths`). */
  readonly callerPaths: readonly string[];
}

/** Why a parameter that names the caller is refused. */
const NAMES_THE_CALLER = "names who the caller is, which this server never takes from a client";

/**
 * Every parameter of one call that this server refuses, by the rules in
 * `rpc-backend-handling.ts`, `rpc-value-shapes.ts` and the reach table's caller rows.
 *
 * @param request - The method, its parameters and its caller paths.
 * @returns The refusals, in a fixed order; empty when every parameter may go on.
 * @example
 * findParameterRefusals({ method: "git.diff", params: { callerSessionId: "s" }, callerPaths: [] });
 * // [{ parameter: "callerSessionId", sentence: "`callerSessionId` is refused: it names who ..." }]
 */
export function findParameterRefusals(request: ParameterRefusalRequest): ParameterRefusal[] {
  const { method, params } = request;
  return [
    ...findRefusedPaths(request),
    ...findIdentityKeys(params),
    ...findRuntimeRefusals(method, params),
    ...RPC_REFUSED_VALUES.filter(
      (rule) => rule.method === method && hasRefusedValue(rule, params),
    ).map(valueRefusal),
    ...findMisshapenValues(method, params).map(valueRefusal),
  ];
}

/**
 * Whether the caller-identity backstop refuses a key name, on every method and at any depth.
 *
 * @param key - A parameter key.
 * @returns True when the name claims a caller identity and no reviewed exception keeps it.
 */
export function isRefusedIdentityKey(key: string): boolean {
  return RPC_IDENTITY_NAME_PATTERN.test(key) && !Object.hasOwn(RPC_IDENTITY_NAME_EXCEPTIONS, key);
}

/** Parameters present at a path refused from a caller, whatever their value. */
function findRefusedPaths(request: ParameterRefusalRequest): ParameterRefusal[] {
  const { method, params } = request;
  const callers = request.callerPaths.map((parameter) => ({
    parameter,
    reason: NAMES_THE_CALLER,
  }));
  const refused = RPC_REFUSED_PARAMETERS.filter((row) => row.method === method);
  const setByServer = RPC_BACKEND_SET_PARAMETERS.filter(
    (row) => row.method === method && row.refusedFromCaller,
  ).map((row) => ({ parameter: row.parameter, reason: "is set by this server" }));
  return [...callers, ...refused, ...setByServer]
    .filter((row) => valuesAtPath(params, row.parameter).length > 0)
    .map((row) => refusal(row.parameter, row.reason));
}

/** Keys at any depth whose name claims a caller identity, by the backstop pattern. */
function findIdentityKeys(params: Readonly<Record<string, unknown>>): ParameterRefusal[] {
  const names = new Set(
    keysIn(params)
      .map((key) => key.name)
      .filter(isRefusedIdentityKey),
  );
  return [...names].map((parameter) => refusal(parameter, `it ${NAMES_THE_CALLER}`));
}

/**
 * Selectors that name another runtime, then the backstop: every host-like key at any depth whose
 * value holds a `runtime:` host, less the keys a refused selector already names.
 */
function findRuntimeRefusals(
  method: string,
  params: Readonly<Record<string, unknown>>,
): ParameterRefusal[] {
  const selectors = RPC_SELECTOR_VALUE_RULES.filter(
    (rule) => rule.method === method && namesAnotherRuntime(rule, params),
  );
  const refusedLeaves = new Set(selectors.map((rule) => pathSegments(rule.parameter).at(-1)));
  const backstop = findRuntimeUnderHostKeys(params).filter((key) => !refusedLeaves.has(key));
  return [
    ...selectors.map((rule) => refusal(rule.parameter, `it ${rule.reason}`)),
    ...backstop.map((parameter) =>
      refusal(parameter, "a `runtime:` host names another Orca runtime"),
    ),
  ];
}

/** Whether a selector's value, in this call, names another runtime. */
function namesAnotherRuntime(
  rule: SelectorValueRule,
  params: Readonly<Record<string, unknown>>,
): boolean {
  const values = valuesAtPath(params, rule.parameter);
  if (rule.values === "every-value") {
    return values.length > 0;
  }
  return (
    rule.values === "runtime-host-id" &&
    stringsIn(values).some((value) => RPC_RUNTIME_HOST_ID_PATTERN.test(value))
  );
}

/** The host-like keys, at any depth, whose value holds a `runtime:` host anywhere inside it. */
function findRuntimeUnderHostKeys(params: Readonly<Record<string, unknown>>): string[] {
  const names = keysIn(params)
    .filter((key) => RPC_HOST_KEY_PATTERN.test(key.name))
    .filter((key) => stringsIn(key.value).some((value) => RPC_RUNTIME_HOST_ID_PATTERN.test(value)))
    .map((key) => key.name);
  return [...new Set(names)];
}

/** Whether a string at or under a refused-value rule's path is refused. */
function hasRefusedValue(
  rule: RefusedValueRule,
  params: Readonly<Record<string, unknown>>,
): boolean {
  return stringsIn(valuesAtPath(params, rule.parameter)).some((value) =>
    isRefusedValue(rule, value),
  );
}

/** The refusal of a parameter, whatever its value. */
function refusal(parameter: string, reason: string): ParameterRefusal {
  return { parameter, reason, sentence: `\`${parameter}\` is refused: ${reason}.` };
}

/** The refusal of a value rule or a shape rule, naming its parameter and its reason. */
function valueRefusal(rule: { parameter: string; reason: string }): ParameterRefusal {
  const { parameter, reason } = rule;
  return { parameter, reason, sentence: `\`${parameter}\` is refused for this value: ${reason}.` };
}
