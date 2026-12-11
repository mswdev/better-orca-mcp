/**
 * Turning a caller's agent reference into the agent it names. This is the only place that turns
 * a reference into the ids Orca's commands take: the chat's or terminal agent's Orca session id
 * for `agent read` and `agent send`, and a terminal agent's handle for mail, terminal input and
 * its screen. The agent's kind and liveness come from a fresh inventory of the target, never
 * from anything the caller says.
 */
import type { TargetName } from "../../../fleet/target.js";
import type { GatedCaller, GatedOutcome } from "../gated-call.js";
import { type InventoryRequest, readInventoryEntries } from "./agent-inventory.js";
import type { AgentRecord, AgentSelectors, InventoryEntry } from "./agent-record.js";
import { parseAgentReference } from "./agent-reference.js";

/** The caller's reference is not in either form this server gives out. */
export class InvalidAgentReferenceError extends Error {
  /** The stable code tools report. */
  readonly code = "invalid_arguments";

  constructor() {
    super("The agent reference is not in the form orca_agent_list returns; copy it from there.");
    this.name = "InvalidAgentReferenceError";
  }
}

/**
 * No agent on the target has the reference. The message names nothing on the target: not the
 * reference, and no other agent.
 */
export class AgentNotFoundError extends Error {
  /** The stable code tools report. */
  readonly code = "agent_not_found";

  /**
   * @param target - The target that was searched, which the caller named.
   */
  constructor(readonly target: TargetName) {
    super(
      "No agent on this target has that reference. Call orca_agent_list for the agents on it; a chat appears there once it has had a turn.",
    );
    this.name = "AgentNotFoundError";
  }
}

/** One agent, found. */
export interface ResolvedAgent {
  /** Its current row. */
  readonly agent: AgentRecord;
  /** The ids Orca's commands take for it, from Orca's own answers. */
  readonly selectors: AgentSelectors;
}

/** Where to look and what for. */
export interface AgentResolutionRequest extends InventoryRequest {
  /** The reference exactly as the caller sent it. */
  readonly reference: string;
}

/**
 * Finds the agent a reference names, from a fresh inventory of the target. The reference is
 * checked against its strict shape first, then matched exactly against each row's current
 * reference. When the same conversation is open in more than one place, the row hosting a live
 * agent is chosen, else the first.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - Target, reference and per-call timeout.
 * @returns The agent and its selectors, or why the inventory was refused or failed.
 * @throws InvalidAgentReferenceError when the reference is not in either form, before any call;
 *   AgentNotFoundError when no agent on the target has it.
 * @example
 * const outcome = await resolveAgent(caller, { target, reference: input.agent });
 * if (outcome.status !== "succeeded") throw toolErrorFromRefusal(outcome);
 */
export async function resolveAgent(
  caller: GatedCaller,
  request: AgentResolutionRequest,
): Promise<GatedOutcome<ResolvedAgent>> {
  if (parseAgentReference(request.reference) === undefined) {
    throw new InvalidAgentReferenceError();
  }
  const listing = await readInventoryEntries(caller, request);
  if (listing.status !== "succeeded") {
    return listing;
  }
  const entry = pickEntry(listing.answer.agents, request.reference);
  if (entry === undefined) {
    throw new AgentNotFoundError(listing.target);
  }
  const answer = { agent: entry.record, selectors: entry.selectors };
  return { status: "succeeded", target: listing.target, answer };
}

/** The row with the reference: one hosting a live agent first. */
function pickEntry(
  entries: readonly InventoryEntry[],
  reference: string,
): InventoryEntry | undefined {
  const matches = entries.filter((entry) => entry.record.reference === reference);
  return matches.find((entry) => entry.record.hostsLiveAgent) ?? matches[0];
}
