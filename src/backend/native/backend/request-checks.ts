import type { Target, TargetName } from "../../../fleet/target.js";
import { assertUsableLimits } from "../../_shared/call-limits.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import { assertArgsMatchOperation, type BackendRequest, type RpcArgs } from "../../request.js";
import { pinRpcParams } from "./request-pinning.js";

/** Parameters as sent to Orca: a plain object, or none. */
export type RpcParams = Readonly<Record<string, unknown>> | undefined;

/** A call's context, with the target it is for. */
export type TargetContext = CallContext & { readonly target: TargetName };

/** One checked request, ready to send. */
export interface CheckedCall {
  readonly target: Target;
  readonly method: string;
  readonly params: RpcParams;
  readonly context: TargetContext;
}

/**
 * Checks what every native request must be: an `rpc:` operation with `rpc` arguments, usable
 * limits, and parameters that are a plain object or absent; then applies the backend's pins
 * (`pinRpcParams`), which refuse what the gate refuses by its parameter rules, an execution host
 * that names another runtime at any depth among them.
 *
 * @param request - The request.
 * @returns The method, parameters and context to send with.
 * @throws OrcaBackendError `not_supported` for a `cli:` operation, `invalid_arguments` otherwise.
 */
export function checkRequest(request: BackendRequest): CheckedCall {
  const context: TargetContext = { target: request.target.name, operation: request.operation };
  if (request.operation.surface !== "rpc") {
    throw callError(context, "not_supported", "The native backend runs rpc: operations only.");
  }
  assertArgsMatchOperation(request);
  assertUsableLimits(request.options, context);
  const params = (request.args as RpcArgs).params;
  if (params !== undefined && !isPlainObject(params)) {
    throw callError(context, "invalid_arguments", "params must be a plain JSON object.");
  }
  const method = request.operation.name;
  return {
    target: request.target,
    method,
    params: pinRpcParams({ method, params, context }),
    context,
  };
}

/** True for an object made by `{}` or `Object.create(null)`: not an array or class instance. */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
