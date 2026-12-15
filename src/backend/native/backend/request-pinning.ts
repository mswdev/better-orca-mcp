import {
  type BackendSetParameter,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_REFUSED_METHODS,
  RPC_SUBSCRIPTION_ENDING_METHODS,
} from "../../../catalog/_shared/rpc-backend-handling.js";
import { findParameterRefusals } from "../../../catalog/_shared/rpc-parameter-refusals.js";
import {
  MAX_RPC_PARAMS_DEPTH,
  nestsDeeperThan,
} from "../../../catalog/_shared/rpc-parameter-walk.js";
import { findCallerParameterPaths } from "../../../catalog/_shared/rpc-parameters/parameter-reach.js";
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
 * deeper than the gate reads, and every parameter the gate refuses by its rules
 * (`findParameterRefusals`, the same code the gate runs): paths refused from a caller, the reach
 * table's caller rows and what only the backend sets, keys that claim a caller identity, selectors
 * and host keys at any depth that name another runtime, refused values and values of the wrong
 * shape. Then it sets what the backend sets.
 * The backend's own subscriptions end when their sockets close (`NativeSubscription.close`), never
 * through a call, so this refusal never stands in their way.
 *
 * @param request - The method, the caller's parameters and the call's context.
 * @returns The parameters to send.
 * @throws OrcaBackendError `not_supported` for a method that ends a subscription or that the
 *   gate refuses whole;
 *   `invalid_arguments` naming the parameter and why, never its value.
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
  const [refused] = findParameterRefusals({
    method,
    params: params ?? {},
    callerPaths: findCallerParameterPaths(method),
  });
  if (refused !== undefined) {
    throw callError(
      context,
      "invalid_arguments",
      `\`${refused.parameter}\` is refused by this server for ${method}: ${refused.reason}.`,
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
