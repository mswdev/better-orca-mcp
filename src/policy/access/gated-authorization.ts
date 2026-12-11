/**
 * Asking the policy gate whether a curated operation may run on a target, without running it.
 *
 * A tool that acts (sends, types, launches) reads the target first: it resolves the agent, checks
 * the repository, and so on. A caller whose tier does not allow the action must be refused before
 * any of those reads, so such a tool asks here first and stops on a denial. The action itself
 * still goes through `callGated`, which authorizes again and writes the audit record. A denial
 * here is not audited: `PolicyGate.authorize` records nothing and calls no backend.
 */
import type { Target } from "../../fleet/target.js";
import type { CuratedOperation } from "./curated-operation.js";
import type { GatedCaller, GatedRefusal } from "./gated-call.js";

/** What the gate would do with one operation on one target. */
export type GatedAuthorization =
  | { readonly status: "allowed" }
  /** The same shape `callGated` returns for a denial, so `toolErrorFromRefusal` reports it. */
  | Extract<GatedRefusal, { readonly status: "denied" }>;

/** Which operation, on which target. */
export interface AuthorizationRequest {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  readonly operation: CuratedOperation<unknown>;
}

/**
 * Asks the policy gate whether the operation may run on the target, for this caller. Calls no
 * backend and records nothing. Tools pass no confirmation prompt, so an operation the tier would
 * have a human confirm is denied here as it would be in `callGated`.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - The target and the operation.
 * @returns `allowed`, or the gate's denial.
 * @example
 * const decision = await authorizeGated(caller, { target, operation: TERMINAL_SEND_OPERATION });
 * if (decision.status === "denied") throw toolErrorFromRefusal(decision);
 */
export async function authorizeGated(
  caller: GatedCaller,
  request: AuthorizationRequest,
): Promise<GatedAuthorization> {
  const operation = request.operation.address;
  const decision = await caller.gate.authorize({
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation,
  });
  if (decision.allowed) {
    return { status: "allowed" };
  }
  const { reason, message } = decision;
  return { status: "denied", target: request.target.name, operation, reason, message };
}
