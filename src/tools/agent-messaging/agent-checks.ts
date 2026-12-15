import { z } from "zod";
import type { Target } from "../../fleet/target.js";
import { type ResolvedAgent, resolveAgent } from "../../policy/access/agents/agent-resolution.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { toKeyword } from "../../policy/access/untrusted-text.js";
import { ToolError, toolErrorFromRefusal } from "../_shared/tool-error.js";

/**
 * What the agent tools share: finding the agent a caller names, the checks before anything is
 * sent or typed, and how an agent's state is reported. The agent's kind and liveness always come
 * from a fresh inventory of the target, never from the caller.
 */

/** How long each inventory read (two calls, at once) may take, in milliseconds. */
export const INVENTORY_READ_TIMEOUT_MS = 10_000;

/** An ISO 8601 time with a zone, as Orca stores a mail's `created_at`. */
export const ORCA_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Said when nothing was sent or typed because of a check. */
export const NOTHING_SENT_SENTENCE = "Nothing was sent or typed.";

/**
 * Finds the agent a caller names, from a fresh inventory.
 *
 * @param caller - Who is calling, for which tool.
 * @param target - The target, from `resolveTarget`.
 * @param reference - The reference as the caller sent it.
 * @returns The agent and the ids Orca's commands take for it.
 * @throws ToolError when the inventory was refused or failed; the reference errors of
 *   `resolveAgent` when it is malformed or names no agent.
 */
export async function findNamedAgent(
  caller: GatedCaller,
  target: Target,
  reference: string,
): Promise<ResolvedAgent> {
  const outcome = await resolveAgent(caller, {
    target,
    reference,
    timeoutMs: INVENTORY_READ_TIMEOUT_MS,
  });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromRefusal(outcome);
  }
  return outcome.answer;
}

/**
 * The terminal handle of a terminal agent the inventory reports live. Only such a row carries a
 * handle: Orca drops an agent's row once it exits, and a row whose terminal process is gone has
 * no handle.
 *
 * @param resolved - The agent, from {@link findNamedAgent}.
 * @returns The handle, for mail, terminal input and waiting.
 * @throws ToolError `agent_not_live` (`effect: none`) when the terminal is not reported as
 *   hosting a live agent.
 */
export function requireLiveTerminalHandle(resolved: ResolvedAgent): string {
  const handle = resolved.selectors.terminalHandle;
  if (
    resolved.agent.kind !== "terminal" ||
    !resolved.agent.hostsLiveAgent ||
    handle === undefined
  ) {
    throw new ToolError({
      code: "agent_not_live",
      message: `Orca does not report a live agent in this agent's terminal. ${NOTHING_SENT_SENTENCE}`,
      target: resolved.agent.target,
      retryable: false,
      effect: "none",
    });
  }
  return handle;
}

/**
 * A chat's Orca session id, which `agent send` takes. Every chat Orca lists has one: it is how a
 * chat is named and resolved.
 *
 * @param resolved - A chat, from {@link findNamedAgent}.
 * @returns The session id.
 * @throws ToolError `not_supported` (`effect: none`) should Orca list a chat without one.
 */
export function requireChatSessionId(resolved: ResolvedAgent): string {
  const id = resolved.selectors.orcaSessionId;
  if (id === undefined) {
    throw unsupportedKindError(resolved);
  }
  return id;
}

/**
 * The error for an agent of a kind this server cannot act on (a kind a newer Orca added).
 *
 * @param resolved - The agent.
 * @returns The `not_supported` error (`effect: none`).
 */
export function unsupportedKindError(resolved: ResolvedAgent): ToolError {
  return new ToolError({
    code: "not_supported",
    message: `Orca reports this agent as a kind this server does not know. ${NOTHING_SENT_SENTENCE}`,
    target: resolved.agent.target,
    retryable: false,
    effect: "none",
  });
}

/**
 * The error for arguments that do not fit the agent the reference names.
 *
 * @param message - What does not fit, and what to pass instead.
 * @returns The `invalid_arguments` error (`effect: none`).
 */
export function argumentMismatchError(message: string): ToolError {
  return new ToolError({ code: "invalid_arguments", message, retryable: false, effect: "none" });
}

/** An agent's state as the agent tools report it. */
export const AgentStateSchema = z.object({
  reference: z
    .string()
    .optional()
    .describe(
      "The agent's current reference. It can differ from the one you passed: a terminal agent's `t.` reference becomes `s.` once Orca names it.",
    ),
  state: z
    .enum(["working", "waiting_for_user", "done", "unknown"])
    .describe(
      "`working`, `waiting_for_user` (needs a person), `done` (its turn ended) or `unknown`.",
    ),
  orcaState: z.string().describe("Orca's own word for the state."),
  blockedOn: z
    .enum(["question", "permission", "sign_in"])
    .optional()
    .describe("What it waits for, when it waits for a person and Orca says."),
  lastTurnOutcome: z
    .enum(["success", "failure", "cancellation"])
    .optional()
    .describe("How its last turn ended, when it is done and Orca says; absent is not success."),
  stateStartedAt: z
    .number()
    .optional()
    .describe("When the state began, in milliseconds since the epoch on the target's clock."),
  updatedAt: z
    .number()
    .describe(
      "Orca's last news of the agent, in milliseconds since the epoch on the target's clock.",
    ),
});

/** One agent's state, reported. */
export type AgentStateOutput = z.infer<typeof AgentStateSchema>;

/**
 * The state fields of an agent, for a result. Every field is a closed word or a number, so none
 * needs marking as untrusted.
 *
 * @param resolved - The agent.
 * @returns Its state.
 */
export function toAgentStateOutput(resolved: ResolvedAgent): AgentStateOutput {
  const { agent } = resolved;
  return {
    ...(agent.reference === undefined ? {} : { reference: agent.reference }),
    state: agent.state,
    orcaState: toKeyword(agent.orcaState),
    ...(agent.blockedOn === undefined ? {} : { blockedOn: agent.blockedOn }),
    ...(agent.lastTurnOutcome === undefined ? {} : { lastTurnOutcome: agent.lastTurnOutcome }),
    ...(agent.stateStartedAt === undefined ? {} : { stateStartedAt: agent.stateStartedAt }),
    updatedAt: agent.updatedAt,
  };
}
