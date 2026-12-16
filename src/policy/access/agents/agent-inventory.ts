/**
 * The agent inventory: which agents are on a target, and what kind and state each is. Every
 * agent tool, and later resources and scripts, reads agents through here.
 *
 * Two gated calls per target, at once:
 * - `agent list`: every agent, chats and terminal agents alike, with its kind, state, title and
 *   last message. It is the inventory: a row exists only if `agent list` lists it.
 * - `worktree ps`: the details `agent list` does not carry, joined to its rows by pane. Only it
 *   says whether a terminal agent's terminal is still connected (`hasLivePty`), gives the
 *   terminal handle mail and terminal input need, and reports the terminal's own status, the
 *   only way to tell a terminal agent's question from its permission prompt (both read
 *   `waiting` in `agent list`). Without it a terminal agent is never reported live.
 *
 * Both answers are requested whole (the high internal output limit of `callGated`) and paged by
 * item by the tools, never by bytes. `worktree ps` reads at most `WORKTREE_PS_READ_LIMIT`
 * worktrees and leaves out worktrees the sidebar hides, which `agent list` includes: an agent in
 * one of those has no details, and so is never reported live.
 */
import type { Target, TargetName } from "../../../fleet/target.js";
import {
  callGated,
  type GatedCaller,
  type GatedOutcome,
  type GatedRefusal,
} from "../gated-call.js";
import {
  AGENT_LIST_OPERATION,
  type AgentListAnswer,
  type AgentListRow,
  AgentListRowSchema,
} from "../operations/agent-list.js";
import {
  isWorktreeListingComplete,
  WORKTREE_AGENTS_OPERATION,
  WORKTREE_PS_READ_LIMIT,
  type WorktreeAgentDetails,
  WorktreeAgentDetailsSchema,
  type WorktreeAgentsAnswer,
} from "../operations/worktree-ps.js";
import {
  type AgentRecord,
  buildInventoryEntry,
  describesSameAgent,
  type InventoryEntry,
} from "./agent-record.js";

/** Whether the details from `worktree ps` were read, and if not, why. */
export type InventoryDetails =
  | {
      readonly read: true;
      /** `worktree ps` covered every worktree it lists (it never lists hidden ones). */
      readonly isComplete: boolean;
    }
  | { readonly read: false; readonly refusal: GatedRefusal };

/** What the inventory holds for one target. */
export interface InventoryListing<Row> {
  readonly agents: readonly Row[];
  /** `agent list` holds every agent the target's runtime is responsible for: Orca did not cut it. */
  readonly isComplete: boolean;
  /** Rows of `agent list` this server could not read (a newer Orca's shape); left out. */
  readonly unreadableCount: number;
  readonly details: InventoryDetails;
}

/** One target's agents. */
export type AgentInventory = InventoryListing<AgentRecord>;

/** Which target to read, and how long each call may take. */
export interface InventoryRequest {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  /** Gives up on each call after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
}

/** The `worktree ps` arguments: the same read limit `orca_worktree_list` uses. */
const DETAILS_INPUT = { flags: { limit: String(WORKTREE_PS_READ_LIMIT) } };

/**
 * Lists one target's agents.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - The target and the per-call timeout.
 * @returns The agents, or why `agent list` was refused or failed. A failed `worktree ps` does not
 *   fail the inventory: its rows then carry no details, and `details` says why.
 * @example
 * const outcome = await readAgentInventory(caller, { target });
 * if (outcome.status === "succeeded") show(outcome.answer.agents);
 */
export async function readAgentInventory(
  caller: GatedCaller,
  request: InventoryRequest,
): Promise<GatedOutcome<AgentInventory>> {
  const outcome = await readInventoryEntries(caller, request);
  if (outcome.status !== "succeeded") {
    return outcome;
  }
  const agents = outcome.answer.agents.map((entry) => entry.record);
  return { ...outcome, answer: { ...outcome.answer, agents } };
}

/**
 * Lists one target's agents with the ids that address each. Only `resolveAgent` reads the ids:
 * tools never pass Orca an id they did not get from a resolution.
 *
 * @param caller - Who is calling, for which tool.
 * @param request - The target and the per-call timeout.
 * @returns As {@link readAgentInventory}, with each row's selectors.
 */
export async function readInventoryEntries(
  caller: GatedCaller,
  request: InventoryRequest,
): Promise<GatedOutcome<InventoryListing<InventoryEntry>>> {
  const timing = request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs };
  const [listed, details] = await Promise.all([
    callGated(caller, { target: request.target, operation: AGENT_LIST_OPERATION, ...timing }),
    callGated(caller, {
      target: request.target,
      operation: WORKTREE_AGENTS_OPERATION,
      input: DETAILS_INPUT,
      ...timing,
    }),
  ]);
  if (listed.status !== "succeeded") {
    return listingRefusal(listed, details);
  }
  const answer = joinListing(listed.target, listed.answer, details);
  return { status: "succeeded", target: listed.target, answer };
}

/**
 * The inventory's refusal when the listing failed. A listing this server never started says
 * nothing about the target, so the details call says what is known of it:
 * - it never started either, or was refused: the listing's refusal as it is (nothing was asked);
 * - it succeeded: the listing's refusal, marked `targetAnswered` (the target was reached and
 *   accepted this server's pairing; the listing did not run);
 * - it started and failed: its own failure, the truth about the target.
 */
function listingRefusal<Answer>(
  listed: GatedRefusal,
  details: GatedOutcome<unknown>,
): GatedOutcome<Answer> {
  if (listed.status === "denied" || listed.failure.serverNeverStarted !== true) {
    return listed;
  }
  if (details.status === "succeeded") {
    return { ...listed, failure: { ...listed.failure, targetAnswered: true } };
  }
  if (details.status === "denied" || details.failure.serverNeverStarted === true) {
    return listed;
  }
  return { status: "failed", target: details.target, failure: details.failure };
}

/** The listing: each readable `agent list` row with its matching details. */
function joinListing(
  target: TargetName,
  answer: AgentListAnswer,
  details: GatedOutcome<WorktreeAgentsAnswer>,
): InventoryListing<InventoryEntry> {
  const detailsByPane =
    details.status === "succeeded" ? indexDetailsByPane(details.answer) : new Map();
  const rows = readRows(answer.agents);
  const agents = rows.map((row) =>
    buildInventoryEntry(target, row, matchingDetails(row, detailsByPane)),
  );
  return {
    agents,
    isComplete: isWorktreeListingComplete(answer),
    unreadableCount: answer.agents.length - rows.length,
    details:
      details.status === "succeeded"
        ? { read: true, isComplete: isWorktreeListingComplete(details.answer) }
        : { read: false, refusal: details },
  };
}

/** The rows this server can read, in Orca's order. */
function readRows(rows: readonly unknown[]): AgentListRow[] {
  return rows.flatMap((row) => {
    const parsed = AgentListRowSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Every readable `worktree ps` agent row by its pane key; the first row wins a repeated key. */
function indexDetailsByPane(answer: WorktreeAgentsAnswer): Map<string, WorktreeAgentDetails> {
  const byPane = new Map<string, WorktreeAgentDetails>();
  for (const row of answer.worktrees.flatMap((worktree) => worktree.agents)) {
    const parsed = WorktreeAgentDetailsSchema.safeParse(row);
    if (parsed.success && !byPane.has(parsed.data.paneKey)) {
      byPane.set(parsed.data.paneKey, parsed.data);
    }
  }
  return byPane;
}

/** The details for a row: its pane's, when they describe the same agent. */
function matchingDetails(
  row: AgentListRow,
  detailsByPane: ReadonlyMap<string, WorktreeAgentDetails>,
): WorktreeAgentDetails | undefined {
  const details = detailsByPane.get(row.paneKey);
  return details !== undefined && describesSameAgent(row, details) ? details : undefined;
}
