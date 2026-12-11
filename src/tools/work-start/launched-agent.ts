import type { Target } from "../../fleet/target.js";
import { findAgentInTerminal } from "../../policy/access/agents/agent-in-terminal.js";
import { formatAgentReference } from "../../policy/access/agents/agent-reference.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import type { Launch } from "../../policy/access/operations/launch/agent-launch.js";
import { isOrcaSessionId } from "../../policy/access/operations/orca-identifiers.js";
import type { PollTiming } from "../_shared/deadline.js";
import type { WorkStartOutput } from "./work-start-plan.js";

/**
 * The reference of an agent Orca has just started, so the caller can send to it and wait on it.
 *
 * - A chat: Orca's launch answer gives its session id, which is its Orca session id, so the
 *   reference `s.<id>` is formed at once and does not change. A chat is listed only once it has
 *   had a turn, so without a prompt Orca submitted, other tools cannot find it yet.
 * - A terminal agent: the launch answer gives only its terminal handle. Until the agent reports
 *   to Orca (a real agent takes a few seconds), its reference is `t.<handle>`, which stops
 *   matching once Orca names it `s.<id>`. So the inventory is read up to
 *   {@link MAX_REFERENCE_READS} times, {@link REFERENCE_POLL_INTERVAL_MS} apart, within
 *   {@link REFERENCE_WAIT_MS}, until the agent in that terminal is named. If it is not named in
 *   time, the last reference seen is returned with `mayChange: true`; if no live agent is seen
 *   in that terminal at all, no reference is returned.
 */

/** Milliseconds between two reads. */
export const REFERENCE_POLL_INTERVAL_MS = 500;
/** The longest the reads may take in all, in milliseconds. */
export const REFERENCE_WAIT_MS = 5000;
/** The most reads, the first included. */
export const MAX_REFERENCE_READS = REFERENCE_WAIT_MS / REFERENCE_POLL_INTERVAL_MS + 1;
/** How long one read may take, in milliseconds. */
const REFERENCE_READ_TIMEOUT_MS = 5000;

/** Said of a chat that has had no turn yet. */
export const CHAT_NOT_LISTED_NOTE =
  "The chat has had no turn yet, so orca_agent_list does not list it and the agent tools cannot find it until it has one.";
/** Said of a terminal agent whose reference could not be formed. */
export const NO_REFERENCE_NOTE =
  "No live agent was reported in the new terminal within a few seconds; call orca_agent_list to find it.";

/** What the result says of the started agent. */
export type LaunchedAgentFields = Pick<WorkStartOutput, "agent" | "agentNote">;

/** Where the agent was started. */
export interface LaunchedAgentRequest {
  readonly caller: GatedCaller;
  readonly target: Target;
  readonly launch: Launch;
  readonly timing: PollTiming;
}

/**
 * The started agent's reference, by the surface Orca reports it started.
 *
 * @param request - The caller, target, Orca's launch answer and the timing.
 * @returns The reference and whether it may still change, and a note when it cannot be used yet.
 */
export async function describeLaunchedAgent(
  request: LaunchedAgentRequest,
): Promise<LaunchedAgentFields> {
  const { outcome, prompt } = request.launch;
  if (outcome.kind === "structured") {
    const sessionId = outcome.sessionId;
    const note = prompt?.outcome === "journaled" ? {} : { agentNote: CHAT_NOT_LISTED_NOTE };
    if (sessionId === undefined || !isOrcaSessionId(sessionId)) {
      return { agentNote: CHAT_NOT_LISTED_NOTE };
    }
    const reference = formatAgentReference({ form: "session", orcaSessionId: sessionId });
    return { agent: { reference, mayChange: false }, ...note };
  }
  const handle = outcome.kind === "terminal" ? outcome.handle : undefined;
  const found = handle === undefined ? undefined : await waitForNamedAgent(request, handle);
  if (found?.agent.reference === undefined) {
    return { agentNote: NO_REFERENCE_NOTE };
  }
  return { agent: { reference: found.agent.reference, mayChange: !found.agent.hasConversation } };
}

/**
 * Reads the agent in the terminal until Orca names it, or the reads run out. Returns what the
 * last read saw, so an agent that has exited in the meantime gives no reference; a read that
 * fails ends the reads with what the read before it saw.
 */
async function waitForNamedAgent(
  request: LaunchedAgentRequest,
  terminalHandle: string,
): Promise<ResolvedAgent | undefined> {
  const deadline = request.timing.startDeadline(REFERENCE_WAIT_MS);
  let seen: ResolvedAgent | undefined;
  for (let reads = 1; ; reads += 1) {
    const outcome = await findAgentInTerminal(request.caller, {
      target: request.target,
      terminalHandle,
      timeoutMs: REFERENCE_READ_TIMEOUT_MS,
    });
    if (outcome.status !== "succeeded") {
      return seen;
    }
    seen = outcome.answer;
    if (
      seen?.agent.hasConversation === true ||
      reads >= MAX_REFERENCE_READS ||
      deadline.hasPassed()
    ) {
      return seen;
    }
    await request.timing.sleep(REFERENCE_POLL_INTERVAL_MS, request.caller.signal);
  }
}
