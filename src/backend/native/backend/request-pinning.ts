import {
  type BackendSetParameter,
  isRefusedValue,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_VALUES,
  RPC_RUNTIME_HOST_ID_PATTERN,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SUBSCRIPTION_ENDING_METHODS,
  type SelectorValueRule,
} from "../../../catalog/_shared/rpc-backend-handling.js";
import {
  MAX_RPC_PARAMS_DEPTH,
  nestsDeeperThan,
  stringsIn,
  valuesAtPath,
} from "../../../catalog/_shared/rpc-parameter-walk.js";
import { callError } from "../../_shared/error-shaping.js";
import type { RpcParams, TargetContext } from "./request-checks.js";

/**
 * The native backend's own pins, the second line behind the policy gate's `rpc:` check, as the CLI
 * backend pins its commands (`src/backend/cli/routed/command-pinning.ts`). Both read the rules in
 * `src/catalog/_shared/rpc-backend-handling.ts`; the gate refuses first, and these hold even when a
 * caller reaches the backend some other way.
 */

/** One request's method, parameters and context. */
export interface PinnedRequest {
  readonly method: string;
  readonly params: RpcParams;
  readonly context: TargetContext;
}

/**
 * Refuses a method no call of which this server sends: one that ends a subscription, and one the
 * policy gate refuses whole (`RPC_REFUSED_METHODS`: pairing material, a webhook's key, and methods
 * that act as the caller), which the gate refuses first.
 */
function refuseWholeMethod(method: string, context: TargetContext): void {
  if (Object.hasOwn(RPC_SUBSCRIPTION_ENDING_METHODS, method)) {
    throw callError(
      context,
      "not_supported",
      `${method} ends a subscription; this server manages its own.`,
    );
  }
  if (Object.hasOwn(RPC_REFUSED_METHODS, method)) {
    throw callError(
      context,
      "not_supported",
      `${method} is refused by this server: ${RPC_REFUSED_METHODS[method]}.`,
    );
  }
}

/**
 * Refuses a method that ends a subscription or that the gate refuses whole, parameters nested
 * deeper than the gate reads, what only the backend sets, every selector value that names another
 * runtime at any depth, and refused values; then sets what the backend sets. Selectors and values
 * are found with the gate's own walk (`valuesAtPath`), so both lines read the same paths.
 * The backend's own subscriptions end when their sockets close (`NativeSubscription.close`), never
 * through a call, so this refusal never stands in their way.
 *
 * @param request - The method, the caller's parameters and the call's context.
 * @returns The parameters to send.
 * @throws OrcaBackendError `not_supported` for a method that ends a subscription or that the
 *   gate refuses whole;
 *   `invalid_arguments` naming the parameter, never its value.
 */
export function pinRpcParams(request: PinnedRequest): RpcParams {
  const { method, params, context } = request;
  refuseWholeMethod(method, context);
  if (nestsDeeperThan(params)) {
    throw callError(
      context,
      "invalid_arguments",
      `params nest deeper than ${MAX_RPC_PARAMS_DEPTH} levels, which this server cannot check.`,
    );
  }
  const refused = findPinnedRefusal(method, params ?? {});
  if (refused !== undefined) {
    throw callError(
      context,
      "invalid_arguments",
      `\`${refused}\` is refused by this server for ${method}.`,
    );
  }
  const sets = RPC_BACKEND_SET_PARAMETERS.filter(
    (row) => row.method === method && appliesTo(row, params),
  );
  if (sets.length === 0) {
    return params;
  }
  return { ...params, ...Object.fromEntries(sets.map((row) => [row.parameter, row.value])) };
}

/**
 * True when the backend sets a parameter on this call: none of its `unlessGiven` holds a string.
 * A `null` or other non-string value names nothing, so it never stops the backend; a caller-relative
 * string was refused before this point.
 */
function appliesTo(row: BackendSetParameter, params: RpcParams): boolean {
  return !row.unlessGiven.some(
    (name) =>
      params !== undefined && Object.hasOwn(params, name) && typeof params[name] === "string",
  );
}

/** The first parameter the backend refuses on this method, if any, by its path. */
function findPinnedRefusal(
  method: string,
  params: Readonly<Record<string, unknown>>,
): string | undefined {
  const setByServer = RPC_BACKEND_SET_PARAMETERS.filter(
    (row) => row.method === method && row.refusedFromCaller && Object.hasOwn(params, row.parameter),
  );
  const selectors = RPC_SELECTOR_VALUE_RULES.filter(
    (rule) => rule.method === method && namesAnotherRuntime(rule, params),
  );
  const refusedValue = RPC_REFUSED_VALUES.filter(
    (rule) =>
      rule.method === method &&
      stringsIn(valuesAtPath(params, rule.parameter)).some((value) => isRefusedValue(rule, value)),
  );
  return [...setByServer, ...selectors, ...refusedValue][0]?.parameter;
}

/**
 * Whether a selector's values in this call name another runtime: any value of an `every-value`
 * selector, and a `runtime:` host id under a `runtime-host-id` one, at whatever depth its path
 * leads.
 */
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
