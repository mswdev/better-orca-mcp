import type { BackendArgs, RpcArgs } from "../../backend/request.js";
import {
  isRefusedValue,
  type RefusedValueRule,
  RPC_ANSWER_SECRET_PATHS,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_HOST_KEY_PATTERN,
  RPC_IDENTITY_NAME_EXCEPTIONS,
  RPC_IDENTITY_NAME_PATTERN,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SUBSCRIPTION_ENDING_METHODS,
  RPC_TOOL_ONLY_METHODS,
  RPC_UNCLASSIFIED_NAME_EXCEPTIONS,
  RPC_UNCLASSIFIED_NAME_PATTERNS,
  RPC_UNCLASSIFIED_REFUSED_NAMES,
  type SelectorValueRule,
} from "../../catalog/_shared/rpc-backend-handling.js";
import { getRpcCatalog, type RpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { findParameterReach } from "../../catalog/_shared/rpc-parameters/parameter-reach.js";
import type { RpcMethodEntry, RpcParams } from "../../catalog/catalog-entry.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { isCredentialKey, REDACTED } from "../../redaction.js";
import type { ArgumentCheck, ArgumentCheckRequest, ArgumentRefusal } from "./argument-check.js";
import {
  isJsonObject,
  keysIn,
  MAX_RPC_PARAMS_DEPTH,
  nestsDeeperThan,
  pathSegments,
  replaceAtPath,
  replaceUnderKeys,
  stringsIn,
  valuesAtPath,
} from "./rpc-parameter-walk.js";

/**
 * The gate's check of a runtime method call (`rpc:`), the twin of the CLI argument check. It reads
 * the pinned method catalog, the reach table and the rules in
 * `src/catalog/_shared/rpc-backend-handling.ts`; it never checks a value's type, which Orca does.
 */

const ACCEPTED: ArgumentCheck = { opensLocalPath: false };

/** A value that names another Orca runtime by its execution host id, as Orca reads it (trimmed). */
const RUNTIME_HOST_ID = /^\s*runtime:/i;

/**
 * Checks one `rpc:` call before the tier matrix decides it, and returns its refusal sentences
 * joined into one detail. Over HTTP a method the pinned catalog lacks is refused in every tier;
 * over stdio it is left to the matrix (unclassified, so `full` only), with the name backstops still
 * applied to its parameters. A method with no class also has every parameter refused, at any depth,
 * whose name points at another machine or claims a caller ({@link findUnclassifiedNames}). A method
 * one tool alone may call is refused, in every tier, to every other tool ({@link findToolOnlyRefusal}).
 *
 * @param request - Transport, operation and, when known, the arguments.
 * @param describe - Joins refusal sentences into one detail.
 * @param catalog - The pinned method catalog; the checked-in one by default.
 * @returns The refusal, if any.
 */
export function checkRpcCall(
  request: ArgumentCheckRequest,
  describe: (sentences: readonly string[]) => string,
  catalog: RpcCatalog = getRpcCatalog(),
): ArgumentCheck {
  const method = catalog.findMethod(request.operation.name);
  const refusal =
    findMethodRefusal(request, method) ??
    (method?.streaming === true ? { reason: "streaming_method" as const } : undefined) ??
    findToolOnlyRefusal(request);
  if (refusal !== undefined) {
    return { refusal, opensLocalPath: false };
  }
  return checkRpcParameters(request, method, describe);
}

/**
 * Checks a stream the server itself holds (`PolicyGate.openServerSubscription`) or whose events a
 * caller reads from the server's journal (`PolicyGate.authorizeStreamRead`): exactly as
 * {@link checkRpcCall}, except that the method streaming is not refused, because no caller calls
 * it. A method that ends a subscription is still refused, and so are an uncatalogued one over
 * HTTP and a method one tool alone may call ({@link findToolOnlyRefusal}), so a stream is never a
 * way round that rule; the parameter rules apply to the stream's fixed parameters.
 *
 * @param request - Transport, operation and the stream's parameters.
 * @param describe - Joins refusal sentences into one detail.
 * @param catalog - The pinned method catalog; the checked-in one by default.
 * @returns The refusal, if any.
 */
export function checkRpcStream(
  request: ArgumentCheckRequest,
  describe: (sentences: readonly string[]) => string,
  catalog: RpcCatalog = getRpcCatalog(),
): ArgumentCheck {
  const method = catalog.findMethod(request.operation.name);
  const refusal = findMethodRefusal(request, method) ?? findToolOnlyRefusal(request);
  if (refusal !== undefined) {
    return { refusal, opensLocalPath: false };
  }
  return checkRpcParameters(request, method, describe);
}

/** The refusals of the method itself: uncatalogued over HTTP, or one that ends a subscription. */
function findMethodRefusal(
  request: ArgumentCheckRequest,
  method: RpcMethodEntry | undefined,
): ArgumentRefusal | undefined {
  if (method === undefined && request.mode === "http") {
    return { reason: "uncatalogued_over_http" };
  }
  if (Object.hasOwn(RPC_SUBSCRIPTION_ENDING_METHODS, request.operation.name)) {
    return { reason: "subscription_method" };
  }
  return undefined;
}

/** The parameter rules, and the name backstops of a method with no class. */
function checkRpcParameters(
  request: ArgumentCheckRequest,
  method: RpcMethodEntry | undefined,
  describe: (sentences: readonly string[]) => string,
): ArgumentCheck {
  const args: RpcArgs | undefined = request.args?.kind === "rpc" ? request.args : undefined;
  const sentences = [
    ...findRpcRefusals(request.operation.name, method, args),
    ...(isClassifiedCall(request) ? [] : findUnclassifiedNames(request.operation.name, args)),
  ];
  if (sentences.length === 0) {
    return ACCEPTED;
  }
  return {
    refusal: { reason: "arguments_refused", detail: describe(sentences) },
    opensLocalPath: false,
  };
}

/**
 * The refusal of a method that one tool alone may call ({@link RPC_TOOL_ONLY_METHODS}), when the
 * call comes from another. The tool is the one the server set for the call, never a client's value.
 *
 * @param request - The call, with the tool it is made for.
 * @returns The refusal, naming the tool to use; undefined when the call may go on.
 */
export function findToolOnlyRefusal(
  request: Pick<ArgumentCheckRequest, "tool" | "operation">,
): ArgumentRefusal | undefined {
  const name = request.operation.name;
  // Own keys only, so a method named like an Object property (`constructor`) is not listed.
  const only = Object.hasOwn(RPC_TOOL_ONLY_METHODS, name) ? RPC_TOOL_ONLY_METHODS[name] : undefined;
  if (only === undefined || request.tool === only.tool) {
    return undefined;
  }
  return {
    reason: "tool_only_method",
    detail: `Only ${only.tool} may call ${name}: ${only.reason}. Call ${only.tool} instead.`,
  };
}

/** Whether the call's method has a class: as the gate's lookup says, else the checked-in table. */
function isClassifiedCall(request: ArgumentCheckRequest): boolean {
  return request.isClassified ?? getClassificationLookup().lookup(request.operation) !== undefined;
}

/**
 * The parameters refused on a method with no class: every key, at any depth, whose name one of
 * `RPC_UNCLASSIFIED_NAME_PATTERNS` matches or `RPC_UNCLASSIFIED_REFUSED_NAMES` lists for it, less
 * the reviewed exceptions and the keys the caller-identity backstop already refuses. Parameters
 * that are not one object, or nest too deep, or a method refused outright, are refused by
 * {@link findRpcRefusals} already and add nothing here.
 *
 * @param name - The method name.
 * @param args - The call's arguments, when known.
 * @returns One sentence per refused name.
 */
export function findUnclassifiedNames(name: string, args: RpcArgs | undefined): string[] {
  const params = args?.params;
  if (
    !isJsonObject(params) ||
    nestsDeeperThan(params) ||
    Object.hasOwn(RPC_REFUSED_METHODS, name)
  ) {
    return [];
  }
  const listed = RPC_UNCLASSIFIED_REFUSED_NAMES[name]?.names ?? [];
  const refused = keysIn(params)
    .map((key) => key.name)
    .filter((key) => listed.includes(key) || isUnclassifiedRefusedName(name, key))
    .filter((key) => !isRefusedIdentityKey(key));
  return [...new Set(refused)].map(
    (key) =>
      `\`${key}\` is refused while ${name} has no class: its name points at another machine or claims a caller.`,
  );
}

/** Whether a pattern refuses a key on an unclassified method, and no reviewed exception keeps it. */
function isUnclassifiedRefusedName(method: string, key: string): boolean {
  return (
    RPC_UNCLASSIFIED_NAME_PATTERNS.some((pattern) => pattern.test(key)) &&
    !Object.hasOwn(RPC_UNCLASSIFIED_NAME_EXCEPTIONS, `${method} ${key}`)
  );
}

/** Whether the caller-identity backstop refuses a key on every method. */
function isRefusedIdentityKey(key: string): boolean {
  return RPC_IDENTITY_NAME_PATTERN.test(key) && !Object.hasOwn(RPC_IDENTITY_NAME_EXCEPTIONS, key);
}

/**
 * A method's answer with each credential `RPC_ANSWER_SECRET_PATHS` names for it replaced by
 * `[redacted]`: credentials under keys that are ordinary words elsewhere, so no global rule names
 * them. Any other method's answer is returned as it is.
 *
 * @param name - The method name.
 * @param answer - Its answer, as the backend returned it.
 * @returns The answer to pass on.
 */
export function removeAnswerSecrets(name: string, answer: unknown): unknown {
  return RPC_ANSWER_SECRET_PATHS.filter((row) => row.method === name).reduce(
    (value, row) => replaceAtPath(value, row.path, REDACTED),
    answer,
  );
}

/**
 * Every reason to refuse a call of one method, in sentences that name parameters and never repeat
 * a value. A method refused outright needs no other sentence.
 *
 * @param name - The method name.
 * @param method - Its catalog entry, or undefined when the catalog lacks it.
 * @param args - The call's arguments, when known.
 * @returns The sentences; empty when the call may go on to the tier matrix.
 */
export function findRpcRefusals(
  name: string,
  method: RpcMethodEntry | undefined,
  args: RpcArgs | undefined,
): string[] {
  const refusedMethod = RPC_REFUSED_METHODS[name];
  if (refusedMethod !== undefined) {
    return [`${name} is refused through this server: ${refusedMethod}.`];
  }
  const params = args?.params;
  if (params === undefined) {
    return [];
  }
  if (!isJsonObject(params)) {
    return ["The parameters must be one JSON object."];
  }
  if (nestsDeeperThan(params)) {
    return [
      `The parameters nest deeper than ${MAX_RPC_PARAMS_DEPTH} levels, which the server cannot check.`,
    ];
  }
  return [...findNameRefusals(name, method, params), ...findValueRefusals(name, params)];
}

/** Refusals by parameter name: undeclared, set by the server, or naming the caller. */
function findNameRefusals(
  name: string,
  method: RpcMethodEntry | undefined,
  params: Record<string, unknown>,
): string[] {
  const declared = method === undefined ? undefined : declaredParameterNames(method.params);
  const undeclared =
    declared === undefined ? [] : Object.keys(params).filter((key) => !declared.has(key));
  return [
    ...undeclared.map((key) => `\`${key}\` is not a parameter of ${name}.`),
    ...findRefusedPaths(name, params),
    ...findIdentityKeys(params),
  ];
}

/**
 * The top-level parameter names a method's schema declares. For a union, a name declared by any
 * alternative counts; a `null` alternative declares none.
 *
 * @param params - The method's parameters, from the catalog.
 * @returns The names, or undefined when the pinned catalog cannot list them.
 */
export function declaredParameterNames(params: RpcParams): ReadonlySet<string> | undefined {
  if (params.kind === "none") {
    return new Set();
  }
  if (params.kind === "unconverted" || params.fallbacks.some((site) => site.pointer === "")) {
    return undefined;
  }
  return namesOfSchema(params.jsonSchema);
}

/** The names one schema declares, or undefined when it is not an object or a union of objects. */
function namesOfSchema(schema: Record<string, unknown>): Set<string> | undefined {
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(alternatives)) {
    return namesOfAlternatives(alternatives);
  }
  return isJsonObject(schema.properties) ? new Set(Object.keys(schema.properties)) : undefined;
}

/** The names any alternative of a union declares, or undefined when one cannot be listed. */
function namesOfAlternatives(alternatives: readonly unknown[]): Set<string> | undefined {
  const names = new Set<string>();
  for (const alternative of alternatives) {
    const own = isNullSchema(alternative) ? new Set<string>() : namesOfAlternative(alternative);
    if (own === undefined) {
      return undefined;
    }
    for (const key of own) {
      names.add(key);
    }
  }
  return names;
}

/** The names one alternative declares. */
function namesOfAlternative(alternative: unknown): Set<string> | undefined {
  return isJsonObject(alternative) ? namesOfSchema(alternative) : undefined;
}

/** True for the schema of `null`. */
function isNullSchema(schema: unknown): boolean {
  return isJsonObject(schema) && schema.type === "null";
}

/** Parameters present at a path this server refuses from a caller, whatever their value. */
function findRefusedPaths(name: string, params: Record<string, unknown>): string[] {
  const reach = findParameterReach(name)
    .filter((row) => row.kind === "caller" || row.callerOnly === true)
    .map((row) => ({
      parameter: row.parameter,
      reason: "names who the caller is, which this server never takes from a client",
    }));
  const refused = RPC_REFUSED_PARAMETERS.filter((row) => row.method === name);
  const setByServer = RPC_BACKEND_SET_PARAMETERS.filter(
    (row) => row.method === name && row.refusedFromCaller,
  ).map((row) => ({ parameter: row.parameter, reason: "is set by this server" }));
  return [...reach, ...refused, ...setByServer]
    .filter((row) => valuesAtPath(params, row.parameter).length > 0)
    .map((row) => `\`${row.parameter}\` is refused: ${row.reason}.`);
}

/** Keys at any depth whose name claims a caller identity, by the backstop pattern. */
function findIdentityKeys(params: Record<string, unknown>): string[] {
  const names = new Set(
    keysIn(params)
      .map((key) => key.name)
      .filter(isRefusedIdentityKey),
  );
  return [...names].map(
    (key) =>
      `\`${key}\` is refused: it names who the caller is, which this server never takes from a client.`,
  );
}

/** Refusals by value: another runtime named, or a value refused for the method. */
function findValueRefusals(name: string, params: Record<string, unknown>): string[] {
  const selectors = RPC_SELECTOR_VALUE_RULES.filter(
    (rule) => rule.method === name && namesAnotherRuntime(rule, params),
  );
  const refusedLeaves = new Set(selectors.map((rule) => pathSegments(rule.parameter).at(-1)));
  const backstop = findRuntimeUnderHostKeys(params).filter((key) => !refusedLeaves.has(key));
  const valueRefusals = RPC_REFUSED_VALUES.filter((rule) => rule.method === name).flatMap((rule) =>
    refusedValue(rule, params),
  );
  return [
    ...selectors.map((rule) => `\`${rule.parameter}\` is refused: it ${rule.reason}.`),
    ...backstop.map(
      (key) => `\`${key}\` is refused: a \`runtime:\` host names another Orca runtime.`,
    ),
    ...valueRefusals,
  ];
}

/** Whether a selector's value, in this call, names another runtime. */
function namesAnotherRuntime(rule: SelectorValueRule, params: Record<string, unknown>): boolean {
  const values = valuesAtPath(params, rule.parameter);
  if (rule.values === "every-value") {
    return values.length > 0;
  }
  return (
    rule.values === "runtime-host-id" &&
    stringsIn(values).some((value) => RUNTIME_HOST_ID.test(value))
  );
}

/** The backstop: every host-like key, at any depth, whose value holds a `runtime:` host. */
function findRuntimeUnderHostKeys(params: Record<string, unknown>): string[] {
  const names = keysIn(params)
    .filter((key) => RPC_HOST_KEY_PATTERN.test(key.name))
    .filter((key) => stringsIn(key.value).some((value) => RUNTIME_HOST_ID.test(value)))
    .map((key) => key.name);
  return [...new Set(names)];
}

/** The refusal of one value rule, when a value it refuses is present. */
function refusedValue(rule: RefusedValueRule, params: Record<string, unknown>): string[] {
  const values = stringsIn(valuesAtPath(params, rule.parameter));
  return values.some((value) => isRefusedValue(rule, value))
    ? [`\`${rule.parameter}\` is refused for this value: ${rule.reason}.`]
    : [];
}

/**
 * The shortest secret value removed from one call's output. A shorter value is no credential, and
 * removing it would rewrite ordinary text.
 */
export const MIN_CALL_SECRET_LENGTH = 4;

/**
 * A runtime method's parameters with each secret replaced where it sits, and nowhere else: every
 * value under a parameter the reach table marks as a secret, and every value under a
 * credential-named key at any depth. A value equal to a secret but at another path is kept, so a
 * caller cannot hide one part of a call by sending the same text again as a "secret".
 *
 * @param name - The method name.
 * @param params - The call's parameters.
 * @param marker - What each secret becomes.
 * @returns A copy; the input is not modified.
 */
export function maskCallSecrets(
  name: string,
  params: Readonly<Record<string, unknown>>,
  marker: string,
): unknown {
  const masked = findParameterReach(name)
    .filter((row) => row.kind === "secret")
    .reduce<unknown>((value, row) => replaceAtPath(value, row.parameter, marker), params);
  return replaceUnderKeys(masked, (key) => isCredentialKey(key), marker);
}

/**
 * The secret values one call sends: every string under a parameter the reach table marks as a
 * secret, and every string under a credential-named key at any depth (which covers the methods
 * the table has no row for). The gate removes them from that call's answer and errors only; they
 * never join the secrets registered for every output, so another call's output is left as it is.
 *
 * @param name - The method name.
 * @param args - The call's arguments.
 * @returns The values, longest first, so a value holding another goes whole.
 */
export function findCallSecrets(name: string, args: BackendArgs | undefined): string[] {
  const params = args?.kind === "rpc" ? args.params : undefined;
  if (!isJsonObject(params)) {
    return [];
  }
  const byRow = findParameterReach(name)
    .filter((row) => row.kind === "secret")
    .flatMap((row) => stringsIn(valuesAtPath(params, row.parameter)));
  const byName = keysIn(params)
    .filter((key) => isCredentialKey(key.name))
    .flatMap((key) => stringsIn(key.value));
  const values = new Set(
    [...byRow, ...byName].filter((value) => value.length >= MIN_CALL_SECRET_LENGTH),
  );
  return [...values].sort((first, second) => second.length - first.length);
}
