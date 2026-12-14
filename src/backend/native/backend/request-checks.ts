import { RPC_HOST_KEY_PATTERN } from "../../../catalog/_shared/rpc-backend-handling.js";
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
 * How Orca spells an execution host that is another runtime: `runtime:<environment id>`
 * (`parseExecutionHostId` in `src/shared/execution-host/execution-host.ts`, which trims first).
 * Any case is refused, which is stricter than Orca.
 */
const RUNTIME_HOST_ID = /^\s*runtime:/i;
/**
 * Keys that may name an execution host or a saved connection: `executionHostId`, `hostId`,
 * `connectionId`, `host`, ...
 */
const HOST_KEY = RPC_HOST_KEY_PATTERN;
/** How deep {@link namesAnotherRuntime} looks; Orca's deepest parameters (pane layouts) are far shallower. */
export const MAX_PARAMS_DEPTH = 64;

/**
 * Checks what every native request must be: an `rpc:` operation with `rpc` arguments, usable
 * limits, parameters that are a plain object or absent, and no execution host that names
 * another runtime; then applies the backend's pins (`pinRpcParams`).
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
  if (namesAnotherRuntime(params, 0)) {
    throw callError(
      context,
      "invalid_arguments",
      `params must not name another runtime as an execution host or nest deeper than ${MAX_PARAMS_DEPTH} levels.`,
    );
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

/**
 * True when a host-named key holds `runtime:<id>`, alone or in a list. An execution host is the
 * target's own machine or one of its SSH targets; another runtime is reached only by naming
 * another target, which the backend resolves itself. Deeper than {@link MAX_PARAMS_DEPTH} counts
 * as naming one, so nothing is let through unchecked.
 */
function namesAnotherRuntime(value: unknown, depth: number): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (depth > MAX_PARAMS_DEPTH) {
    return true;
  }
  return Object.entries(value).some(
    ([key, entry]) =>
      (HOST_KEY.test(key) && holdsRuntimeHostId(entry)) || namesAnotherRuntime(entry, depth + 1),
  );
}

/** True for `runtime:<id>`, or a list holding one. */
function holdsRuntimeHostId(value: unknown): boolean {
  const values = Array.isArray(value) ? value : [value];
  return values.some((entry) => typeof entry === "string" && RUNTIME_HOST_ID.test(entry));
}
