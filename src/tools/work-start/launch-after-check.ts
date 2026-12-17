import { readAgentInventory } from "../../policy/access/agents/agent-inventory.js";
import { callGated } from "../../policy/access/gated-call.js";
import {
  isWorktreeListingComplete,
  WORKTREE_PS_OPERATION,
  WORKTREE_PS_READ_LIMIT,
  type WorktreePsRow,
} from "../../policy/access/operations/worktree-ps.js";
import { findWorktreeByName, withRowsAskedFor } from "./work-start-checks.js";
import type { AgentSnapshot, LaunchPlan, WorkStartOutput } from "./work-start-plan.js";

/**
 * One look at what exists after a launch that failed or that Orca could not confirm. Orca can
 * create a worktree and then fail to start its agent, and a lost reply hides whether either
 * happened, so a failure is never taken to mean nothing exists. The look reads `worktree ps` for
 * the worktree and the agent inventory for agents of the requested kind in it that were not
 * there before (an existing worktree's agents are read before the launch). Each part says when
 * it could not tell: a listing that was refused, failed or cut short is `undetermined`, never
 * `not_found`.
 */

/** The `worktree ps` arguments: the same read limit `orca_worktree_list` uses. */
const WORKTREE_PS_INPUT = { flags: { limit: String(WORKTREE_PS_READ_LIMIT) } };

/** What the look found. */
export type AfterCheck = NonNullable<WorkStartOutput["check"]>;

/** The look's findings with the worktree row it found, when it found one. */
export interface AfterCheckFindings {
  readonly check: AfterCheck;
  readonly worktree?: WorktreePsRow;
}

/**
 * Looks once for the worktree and new agents in it.
 *
 * @param plan - The launch that failed.
 * @param snapshot - The agents in an existing worktree before the launch.
 * @returns What exists, and what could not be determined.
 */
export async function checkAfterLaunch(
  plan: LaunchPlan,
  snapshot: AgentSnapshot,
): Promise<AfterCheckFindings> {
  const worktree = await findWorktree(plan);
  if (worktree.status !== "found") {
    // No agent can run in a worktree that does not exist; an unread listing settles nothing.
    const agentsDetermined = worktree.status === "not_found";
    return { check: { worktree: worktree.status, agents: [], agentsDetermined } };
  }
  const agents = await findNewAgents(plan, worktree.row.worktreeId, snapshot);
  return {
    check: {
      worktree: "found",
      agents: agents ?? [],
      agentsDetermined: agents !== undefined,
    },
    worktree: worktree.row,
  };
}

/** The worktree the launch was for: by name in the repository, or by its id. */
async function findWorktree(
  plan: LaunchPlan,
): Promise<{ status: "found"; row: WorktreePsRow } | { status: "not_found" | "undetermined" }> {
  const outcome = await callGated(plan.caller, {
    target: plan.target,
    operation: WORKTREE_PS_OPERATION,
    input: WORKTREE_PS_INPUT,
  });
  if (outcome.status !== "succeeded") {
    return { status: "undetermined" };
  }
  const answer = withRowsAskedFor(outcome.answer);
  const { placement } = plan;
  const row =
    placement.kind === "new"
      ? findWorktreeByName(answer, plan.repository.id, placement.name)
      : answer.worktrees.find((candidate) => candidate.worktreeId === placement.worktreeId);
  if (row !== undefined) {
    return { status: "found", row };
  }
  return { status: isWorktreeListingComplete(answer) ? "not_found" : "undetermined" };
}

/**
 * References of agents of the requested kind in the worktree, less those there before; every
 * agent in a new worktree is new. `undefined` when they cannot be read, or when an existing
 * worktree's agents could not be read before the launch.
 */
async function findNewAgents(
  plan: LaunchPlan,
  worktreeId: string,
  snapshot: AgentSnapshot,
): Promise<string[] | undefined> {
  if (plan.placement.kind === "existing" && snapshot === undefined) {
    return undefined;
  }
  const inventory = await readAgentInventory(plan.caller, { target: plan.target });
  if (inventory.status !== "succeeded") {
    return undefined;
  }
  return inventory.answer.agents
    .filter((agent) => agent.worktreeId === worktreeId && agent.agentType === plan.agent)
    .flatMap((agent) => (agent.reference === undefined ? [] : [agent.reference]))
    .filter((reference) => !(snapshot?.has(reference) ?? false));
}
