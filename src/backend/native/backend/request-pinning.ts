import {
  type BackendSetParameter,
  isRefusedValue,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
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
 * Refuses what only the backend sets, every top-level selector whose every value names another
 * runtime, and refused values; then sets what the backend sets.
 *
 * @param request - The method, the caller's parameters and the call's context.
 * @returns The parameters to send.
 * @throws OrcaBackendError `invalid_arguments` naming the parameter, never its value.
 */
export function pinRpcParams(request: PinnedRequest): RpcParams {
  const { method, params, context } = request;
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

/** True when the backend sets a parameter on this call: none of its `unlessGiven` is present. */
function appliesTo(row: BackendSetParameter, params: RpcParams): boolean {
  return !row.unlessGiven.some((name) => params !== undefined && Object.hasOwn(params, name));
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
      topLevelStrings(params[rule.parameter]).some((value) => isRefusedValue(rule, value)),
  );
  return [...setByServer, ...everyValue, ...refusedValue][0]?.parameter;
}

/** A top-level value's strings: the value itself, or the strings of a list. */
function topLevelStrings(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((entry): entry is string => typeof entry === "string");
}
