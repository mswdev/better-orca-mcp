/**
 * Finding the agent in one terminal, by the terminal's handle. A tool that has just started an
 * agent knows only the handle Orca's launch answer gave it, and a tool that typed into a terminal
 * checks that an agent is still there. This is not a way to name an agent: callers still name
 * agents only by reference (`resolveAgent`), and the handle passed here comes from Orca's own
 * answers, never from a client.
 */
import type { GatedCaller, GatedOutcome } from "../gated-call.js";
import { isTerminalHandle } from "../operations/orca-identifiers.js";
import { type InventoryRequest, readInventoryEntries } from "./agent-inventory.js";
import type { ResolvedAgent } from "./agent-resolution.js";

/** Where to look and for which terminal. */
export interface TerminalAgentRequest extends InventoryRequest {
  /** A terminal handle from Orca's own answer (a launch receipt, or a resolved agent's selectors). */
  readonly terminalHandle: string;
}

/**
 * Finds the agent the inventory reports live in a terminal, from a fresh inventory of the target.
 * A row matches only when its selectors carry the handle, which they do only while Orca reports
 * the terminal's process connected (`hasLivePty`), and when it hosts a live agent. So an agent
 * that has exited, or a terminal with no agent, gives `undefined`: a caller never gets a
 * reference to an agent that is gone.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - Target, terminal handle and per-call timeout.
 * @returns The agent and its selectors, `undefined` when no live agent is in that terminal or the
 *   handle is not in the form Orca gives (checked before any call), or why the inventory was
 *   refused or failed.
 * @example
 * const found = await findAgentInTerminal(caller, { target, terminalHandle: launch.handle });
 * if (found.status === "succeeded" && found.answer !== undefined) use(found.answer.agent.reference);
 */
export async function findAgentInTerminal(
  caller: GatedCaller,
  request: TerminalAgentRequest,
): Promise<GatedOutcome<ResolvedAgent | undefined>> {
  if (!isTerminalHandle(request.terminalHandle)) {
    return { status: "succeeded", target: request.target.name, answer: undefined };
  }
  const listing = await readInventoryEntries(caller, request);
  if (listing.status !== "succeeded") {
    return listing;
  }
  const entry = listing.answer.agents.find(
    (candidate) =>
      candidate.selectors.terminalHandle === request.terminalHandle &&
      candidate.record.hostsLiveAgent,
  );
  const answer =
    entry === undefined ? undefined : { agent: entry.record, selectors: entry.selectors };
  return { status: "succeeded", target: listing.target, answer };
}
