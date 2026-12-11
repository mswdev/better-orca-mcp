import type { Target } from "../../fleet/target.js";
import { readAgentInventory } from "../../policy/access/agents/agent-inventory.js";
import { callGated, type GatedCaller, type GatedOutcome } from "../../policy/access/gated-call.js";
import {
  AGENT_INSTALLED_OPERATION,
  AGENT_MODELS_OPERATION,
  REPO_LIST_OPERATION,
  type RepoListAnswer,
} from "../../policy/access/operations/launch/launch-checks.js";
import {
  WORKTREE_PS_OPERATION,
  WORKTREE_PS_READ_LIMIT,
  type WorktreePsAnswer,
  type WorktreePsRow,
} from "../../policy/access/operations/worktree-ps.js";
import { ToolError, type ToolErrorCode, toolErrorFromRefusal } from "../_shared/tool-error.js";
import type { AgentSnapshot, Placement, Repository } from "./work-start-plan.js";

/**
 * The reads `orca_work_start` makes before it creates or launches anything, each a `read`
 * operation through the policy gate: the repository exists, the worktree name is free (or the
 * existing worktree exists in that repository), the agent is installed, and the model and effort
 * exist. Any failure stops the call before the launch, with nothing created or started.
 */

/** The `worktree ps` arguments: the same read limit `orca_worktree_list` uses. */
const WORKTREE_PS_INPUT = { flags: { limit: String(WORKTREE_PS_READ_LIMIT) } };
/** A branch's ref prefix. */
const BRANCH_REF_PREFIX = "refs/heads/";
/** Said by every refusal before the launch. */
const NOTHING_STARTED_SENTENCE = "Nothing was created or started.";

/** What the checks are given. */
export interface PreCheckRequest {
  readonly caller: GatedCaller;
  readonly target: Target;
  /** The repository's id or name, as the caller sent it. */
  readonly repository: string;
  readonly placement: Placement;
  readonly agent: string;
  readonly model?: string;
  readonly effort?: string;
}

/** What the checks found. */
export interface PreCheckFindings {
  readonly repository: Repository;
  /** The existing worktree's row, for an existing worktree. */
  readonly existingWorktree?: WorktreePsRow;
  /** The agents already in an existing worktree, when they could be read. */
  readonly snapshot: AgentSnapshot;
}

/**
 * Runs every check, the independent reads at once.
 *
 * @param request - The caller, target and what is to be launched.
 * @returns The repository and, for an existing worktree, its row and the agents in it.
 * @throws ToolError (`effect: none`) for the first check that fails.
 */
export async function runPreChecks(request: PreCheckRequest): Promise<PreCheckFindings> {
  const { caller, target } = request;
  const [repos, worktrees, installed, snapshot] = await Promise.all([
    readOrRefuse(callGated(caller, { target, operation: REPO_LIST_OPERATION })),
    readOrRefuse(
      callGated(caller, { target, operation: WORKTREE_PS_OPERATION, input: WORKTREE_PS_INPUT }),
    ),
    readOrRefuse(callGated(caller, { target, operation: AGENT_INSTALLED_OPERATION })),
    readSnapshot(request),
  ]);
  const repository = findRepository(repos, request.repository, target);
  const existingWorktree = checkPlacement(worktrees, { request, repository });
  if (!installed.agents.some((agent) => agent.id === request.agent)) {
    throw refusal("agent_not_installed", "That agent is not installed on the target.", target);
  }
  await checkModel(request, existingWorktree);
  return { repository, ...(existingWorktree === undefined ? {} : { existingWorktree }), snapshot };
}

/**
 * The row of a worktree with the given name in the repository: its title, folder or branch.
 *
 * @param answer - A `worktree ps` answer.
 * @param repositoryId - The repository's id.
 * @param name - The worktree name asked for.
 * @returns The row, or `undefined`.
 */
export function findWorktreeByName(
  answer: WorktreePsAnswer,
  repositoryId: string,
  name: string,
): WorktreePsRow | undefined {
  return answer.worktrees.find(
    (row) =>
      row.repoId === repositoryId &&
      (row.displayName === name ||
        row.path.split("/").pop() === name ||
        row.branch === `${BRANCH_REF_PREFIX}${name}`),
  );
}

/** A read's answer, or its failure as an error that says nothing was started. */
async function readOrRefuse<Answer>(pending: Promise<GatedOutcome<Answer>>): Promise<Answer> {
  const outcome = await pending;
  if (outcome.status !== "succeeded") {
    const { details } = toolErrorFromRefusal(outcome);
    throw new ToolError({
      ...details,
      message: `${details.message} ${NOTHING_STARTED_SENTENCE}`,
      effect: "none",
    });
  }
  return outcome.answer;
}

/** The agents in an existing worktree; `undefined` for a new one, or when they cannot be read. */
async function readSnapshot(request: PreCheckRequest): Promise<AgentSnapshot> {
  if (request.placement.kind !== "existing") {
    return undefined;
  }
  const { worktreeId } = request.placement;
  const inventory = await readAgentInventory(request.caller, { target: request.target });
  if (inventory.status !== "succeeded") {
    return undefined;
  }
  const references = inventory.answer.agents
    .filter((agent) => agent.worktreeId === worktreeId && agent.reference !== undefined)
    .map((agent) => agent.reference as string);
  return new Set(references);
}

/** The one repository with that id, else the one with that exact name. */
function findRepository(answer: RepoListAnswer, wanted: string, target: Target): Repository {
  const byId = answer.repos.find((repo) => repo.id === wanted);
  const matches =
    byId === undefined ? answer.repos.filter((repo) => repo.displayName === wanted) : [byId];
  if (matches.length > 1) {
    throw refusal(
      "invalid_arguments",
      "More than one repository has that name; pass its id.",
      target,
    );
  }
  const [repo] = matches;
  if (repo === undefined) {
    throw refusal(
      "repository_not_found",
      "No repository on the target has that id or name.",
      target,
    );
  }
  return { id: repo.id, name: repo.displayName };
}

/** A new name must be free; an existing worktree must exist, in the repository. */
function checkPlacement(
  answer: WorktreePsAnswer,
  context: { readonly request: PreCheckRequest; readonly repository: Repository },
): WorktreePsRow | undefined {
  const { request, repository } = context;
  const { placement, target } = request;
  if (placement.kind === "new") {
    if (findWorktreeByName(answer, repository.id, placement.name) !== undefined) {
      throw refusal(
        "worktree_exists",
        "The repository already has a worktree with that name.",
        target,
      );
    }
    return undefined;
  }
  const row = answer.worktrees.find((candidate) => candidate.worktreeId === placement.worktreeId);
  if (row === undefined) {
    throw refusal("worktree_not_found", "No worktree on the target has that id.", target);
  }
  if (row.repoId !== repository.id) {
    throw refusal("invalid_arguments", "That worktree belongs to another repository.", target);
  }
  return row;
}

/** The model must be one `agent models` lists, and the effort one it lists for that model. */
async function checkModel(
  request: PreCheckRequest,
  existing: WorktreePsRow | undefined,
): Promise<void> {
  const { model, effort, target } = request;
  if (model === undefined) {
    return;
  }
  const flags: Record<string, string> = { agent: request.agent };
  if (existing !== undefined) {
    flags.worktree = `id:${existing.worktreeId}`;
  }
  const answer = await readOrRefuse(
    callGated(request.caller, { target, operation: AGENT_MODELS_OPERATION, input: { flags } }),
  );
  const found = answer.models.find((candidate) => candidate.id === model);
  if (found === undefined) {
    throw refusal(
      "model_not_available",
      "The agent offers no model with that id on the target.",
      target,
    );
  }
  // When Orca could not learn the model's efforts, it lists none; the launch then judges.
  if (effort !== undefined && found.effortsKnown !== false && !found.efforts?.includes(effort)) {
    throw refusal("model_not_available", "That model does not offer that effort.", target);
  }
}

/** A refusal before the launch. */
function refusal(code: ToolErrorCode, message: string, target: Target): ToolError {
  return new ToolError({
    code,
    message: `${message} ${NOTHING_STARTED_SENTENCE}`,
    target: target.name,
    retryable: false,
    effect: "none",
  });
}
