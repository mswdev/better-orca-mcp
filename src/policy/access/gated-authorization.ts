/**
 * Asking the policy gate whether a curated operation may run on a target, without running it.
 *
 * A tool that acts (sends, types, launches) may read the target first: it resolves the agent,
 * checks the repository, and so on. Where the tier alone decides, a caller whose tier does not
 * allow the action is refused before any of those reads. Where the class depends on the call's
 * arguments (`orchestration send`, `agent send`), the tool asks once it knows them, after its
 * reads and before anything is sent. The action itself still goes through `callGated`, which
 * authorizes again and records its decision. The gate records a denial here too, with the
 * arguments given; an allowance here records nothing.
 */
import type { CliArgs } from "../../backend/request.js";
import type { Target } from "../../fleet/target.js";
import {
  buildCliArgs,
  CuratedArgumentError,
  type CuratedInput,
  type CuratedOperation,
} from "./curated-operation.js";
import type { GatedCaller, GatedRefusal } from "./gated-call.js";

/**
 * What the gate would do with one operation on one target: `allowed`, or the same refusal
 * `callGated` would return (a denial, or `invalid_arguments` for input the operation does not
 * accept), so `toolErrorFromActionRefusal` reports it.
 */
export type GatedAuthorization = { readonly status: "allowed" } | GatedRefusal;

/** Which operation, on which target, with which input. */
export interface AuthorizationRequest {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  readonly operation: CuratedOperation<unknown>;
  /**
   * The input the call will run with. Pass it whenever the operation's class can depend on its
   * arguments: without it, the gate decides by the stricter class.
   */
  readonly input?: CuratedInput;
}

/** The arguments the input builds, `undefined` without input, or the refusal of bad input. */
function argsOf(request: AuthorizationRequest): CliArgs | GatedRefusal | undefined {
  if (request.input === undefined) {
    return undefined;
  }
  try {
    return buildCliArgs(request.operation, request.input);
  } catch (error) {
    if (!(error instanceof CuratedArgumentError)) {
      throw error;
    }
    const operation = request.operation.address;
    const failure = { code: "invalid_arguments", message: error.message, operation } as const;
    return {
      status: "failed",
      target: request.target.name,
      failure: { ...failure, retryable: false },
    };
  }
}

/**
 * Asks the policy gate whether the operation may run on the target with the given input, for
 * this caller. Calls no backend; the gate records a denial. Tools pass no confirmation prompt, so
 * an operation the tier would have a human confirm is denied here as it would be in `callGated`.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - The target, the operation and, when known, the input.
 * @returns `allowed`, the gate's denial, or the `invalid_arguments` failure for bad input.
 * @example
 * const input = { flags: { to: handle, subject: MAIL_SUBJECT, body } };
 * const decision = await authorizeGated(caller, { target, operation, input });
 * if (decision.status !== "allowed") throw toolErrorFromActionRefusal(decision);
 */
export async function authorizeGated(
  caller: GatedCaller,
  request: AuthorizationRequest,
): Promise<GatedAuthorization> {
  const args = argsOf(request);
  if (args !== undefined && "status" in args) {
    return args;
  }
  const operation = request.operation.address;
  const decision = await caller.gate.authorize({
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation,
    ...(args === undefined ? {} : { args }),
  });
  if (decision.allowed) {
    return { status: "allowed" };
  }
  const { reason, message } = decision;
  return { status: "denied", target: request.target.name, operation, reason, message };
}
