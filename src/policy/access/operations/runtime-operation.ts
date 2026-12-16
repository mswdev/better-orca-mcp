/**
 * The curated form of an Orca runtime method (`rpc:`), the counterpart of a CLI
 * `CuratedOperation`: its address, a strict schema of the parameters a tool builds, and a
 * schema of the part of Orca's answer the tool reads. See the developer note at the top of
 * `curated-operation.ts`.
 */
import type { z } from "zod";
import type { RpcArgs } from "../../../backend/request.js";
import { formatOperationAddress, type OperationAddress } from "../../../catalog/operation.js";
import type { Target } from "../../../fleet/target.js";
import type { GatedAuthorization } from "../gated-authorization.js";
import {
  CURATED_ANSWER_LIMIT_BYTES,
  executeInRun,
  type GatedCaller,
  type GatedOutcome,
  type GatedRefusal,
  toGatedOutcome,
} from "../gated-call.js";

/** A runtime method's parameters: one JSON object. */
export type RuntimeParams = Readonly<Record<string, unknown>>;

/** One Orca runtime method a curated tool calls. */
export interface RuntimeOperation<Params extends RuntimeParams, Answer> {
  /** The method, for example `rpc:agentSession.history`. */
  readonly address: OperationAddress;
  /**
   * The parameters the tool builds, as a strict schema: a call whose parameters do not fit it is
   * refused before the gate, so nothing outside it ever reaches Orca.
   */
  readonly params: z.ZodType<Params>;
  /** The part of Orca's answer (the RPC `result`) the tool reads. */
  readonly answer: z.ZodType<Answer>;
}

/** One call of a runtime method: where, which, with which parameters. */
export interface RuntimeRequest<Params extends RuntimeParams, Answer> {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  readonly operation: RuntimeOperation<Params, Answer>;
  readonly params: Params;
  /** Gives up after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
}

/**
 * Calls one runtime method on one target through the policy gate and reads its answer. The
 * parameters are checked against the operation's schema first, and sent as the JSON they are
 * written as (a value JSON drops, such as `undefined`, is dropped before the gate sees it), so the
 * gate classifies exactly what Orca receives.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - Target, operation, parameters and an optional timeout.
 * @returns The parsed answer, the gate's denial, or a client-safe failure (`invalid_arguments`
 *   for parameters outside the schema, made without calling the gate). Never rejects for these.
 * @example
 * const outcome = await callRuntimeGated(caller, { target, operation: CHAT_ITEM_OPERATION, params });
 */
export async function callRuntimeGated<Params extends RuntimeParams, Answer>(
  caller: GatedCaller,
  request: RuntimeRequest<Params, Answer>,
): Promise<GatedOutcome<Answer>> {
  const wire = wireParams(request);
  if (!wire.fits) {
    return wire.refusal;
  }
  const call = {
    ...queryOf(caller, request),
    args: { kind: "rpc" as const, params: wire.params },
    options: {
      outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
      ...(caller.signal === undefined ? {} : { signal: caller.signal }),
    },
  };
  const scope = { target: request.target.name, operation: request.operation };
  return executeInRun(caller, call, (execution, run) => toGatedOutcome(execution, scope, run));
}

/** Which runtime method, on which target, with which parameters if they are known. */
export interface RuntimeAuthorizationRequest<Params extends RuntimeParams, Answer> {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  readonly operation: RuntimeOperation<Params, Answer>;
  /**
   * The parameters the call will run with. Pass them whenever the method's class can depend on
   * them: without them, the gate decides by the stricter class.
   */
  readonly params?: Params;
}

/**
 * Asks the policy gate whether a runtime method may run, without running it. The gate records a
 * denial; an allowance records nothing, as for `authorizeGated`. The call itself still goes
 * through {@link callRuntimeGated}, which authorizes again.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - Target, operation and, when known, the parameters.
 * @returns `allowed`, the gate's denial, or `invalid_arguments` for parameters outside the schema.
 */
export async function authorizeRuntimeGated<Params extends RuntimeParams, Answer>(
  caller: GatedCaller,
  request: RuntimeAuthorizationRequest<Params, Answer>,
): Promise<GatedAuthorization> {
  const { params } = request;
  const wire = params === undefined ? undefined : wireParams({ ...request, params });
  if (wire !== undefined && !wire.fits) {
    return wire.refusal;
  }
  const decision = await caller.gate.authorize({
    ...queryOf(caller, request),
    ...(wire === undefined ? {} : { args: { kind: "rpc", params: wire.params } as const }),
  });
  if (decision.allowed) {
    return { status: "allowed" };
  }
  const { reason, message } = decision;
  const operation = request.operation.address;
  return { status: "denied", target: request.target.name, operation, reason, message };
}

/** Who asks, for which target and operation: the fields a gate query and a call share. */
function queryOf(
  caller: GatedCaller,
  request: Pick<RuntimeRequest<RuntimeParams, unknown>, "target" | "operation">,
) {
  return {
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation: request.operation.address,
  };
}

/** The parameters object Orca receives. */
type RpcParams = NonNullable<RpcArgs["params"]>;

/** Parameters that fit the schema, as Orca will receive them, or their refusal. */
type WireParams =
  | { readonly fits: true; readonly params: RpcParams }
  | { readonly fits: false; readonly refusal: GatedRefusal };

/**
 * The parameters as Orca will receive them, or the refusal of parameters outside the schema. The
 * refusal names the paths that do not fit, never a value.
 */
function wireParams(request: RuntimeRequest<RuntimeParams, unknown>): WireParams {
  const parsed = request.operation.params.safeParse(request.params);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join(".") || "params");
    const name = formatOperationAddress(request.operation.address);
    const message = `The parameters for ${name} do not fit at: ${[...new Set(paths)].join(", ")}.`;
    const operation = request.operation.address;
    const failure = { code: "invalid_arguments", message, operation, retryable: false } as const;
    return { fits: false, refusal: { status: "failed", target: request.target.name, failure } };
  }
  return { fits: true, params: JSON.parse(JSON.stringify(parsed.data)) as RpcParams };
}
