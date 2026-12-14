import {
  type BackendSetParameter,
  isRefusedValue,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SUBSCRIPTION_ENDING_METHODS,
} from "../../../catalog/_shared/rpc-backend-handling.js";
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
 * Refuses a method that ends a subscription or that the gate refuses whole, what only the backend
 * sets, every top-level selector whose every value names another runtime, and refused values; then
 * sets what the backend sets.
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

/** The first top-level parameter the backend refuses on this method, if any. */
function findPinnedRefusal(
  method: string,
  params: Readonly<Record<string, unknown>>,
): string | undefined {
  const isPresent = (name: string) => Object.hasOwn(params, name);
  const setByServer = RPC_BACKEND_SET_PARAMETERS.filter(
    (row) => row.method === method && row.refusedFromCaller && isPresent(row.parameter),
  );
  const everyValue = RPC_SELECTOR_VALUE_RULES.filter(
    (rule) => rule.method === method && rule.values === "every-value" && isPresent(rule.parameter),
  );
  const refusedValue = RPC_REFUSED_VALUES.filter(
    (rule) =>
      rule.method === method &&
      stringsAt(params, rule.parameter).some((value) => isRefusedValue(rule, value)),
  );
  return [...setByServer, ...everyValue, ...refusedValue][0]?.parameter;
}

/** An object's own value under a key, or undefined for anything else. */
function ownValue(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * The strings at a dotted path of own keys: the value itself, or the strings of a list there.
 * The refused-value rules name plain paths, with no list or map segment.
 */
function stringsAt(params: Readonly<Record<string, unknown>>, path: string): string[] {
  let value: unknown = params;
  for (const key of path.split(".")) {
    value = ownValue(value, key);
  }
  const values = Array.isArray(value) ? value : [value];
  return values.filter((entry): entry is string => typeof entry === "string");
}
