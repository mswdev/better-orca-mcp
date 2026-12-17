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
import {
  type ActingCheckWords,
  toolErrorFromActingCheckRefusal,
  toolErrorFromCheckRefusal,
} from "../_shared/action-errors.js";
import { ToolError, type ToolErrorCode } from "../_shared/tool-error.js";
import type { AgentSnapshot, Placement, Repository } from "./work-start-plan.js";

/**
 * The checks `orca_work_start` makes before it creates or launches anything, each through the
 * policy gate: the repository exists, the worktree name is free (or the existing worktree exists
 * in that repository), and the agent is installed, with three `read` operations at once; then,
 * when a model is asked for, that the model and effort exist. Any failure stops the call before
 * the launch: no worktree is created and no agent is launched.
 *
 * The model check is not a read. `agent models` is classed `exec`: to answer, Orca may start the
 * agent's own CLI on the target to list its models, and save that list (Orca reference, pinned
 * commit: `src/cli/agents/agent-models.ts:84-101`, both forms with `waitForListing`;
 * `src/main/native-chat/agent-model-catalog/agent-model-catalog-probe-runner.ts:92-105`;
 * `agent-model-catalog-entry-lifetime.ts:232,255`). So once it has reached the target, a refusal
 * says that it may have done so (`effect: partial`), never that nothing was started.
 */

/** The `worktree ps` arguments: the same read limit `orca_worktree_list` uses. */
const WORKTREE_PS_INPUT = { flags: { limit: String(WORKTREE_PS_READ_LIMIT) } };
/** A branch's ref prefix. */
const BRANCH_REF_PREFIX = "refs/heads/";
/** Said by every refusal before the model check: only reads have run. */
const NOTHING_STARTED_SENTENCE = "Nothing was created or started.";
/** What the tool certainly did not do when the model check, or what follows it, refuses. */
const NOT_LAUNCHED_SENTENCE = "No worktree was created and no agent was launched.";
/** What the model check may have done once it reached the target. */
const MODEL_CHECK_MAY_HAVE_RUN_SENTENCE =
  "The model check may have started the agent's CLI on the target to list its models, and Orca may have saved that list.";
/** The words of a model check that failed. */
const MODEL_CHECK_WORDS: ActingCheckWords = {
  mayHaveRun: MODEL_CHECK_MAY_HAVE_RUN_SENTENCE,
  notDone: NOT_LAUNCHED_SENTENCE,
};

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
 * @throws ToolError for the first check that fails: `effect: none` before the model check reached
 *   the target, `effect: partial` after.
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
  const existingWorktree = checkPlacement(withRowsAskedFor(worktrees), { request, repository });
  if (!installed.agents.some((agent) => agent.id === request.agent)) {
    throw refusal("agent_not_installed", "That agent is not installed on the target.", target);
  }
  await checkModel(request, existingWorktree);
  return { repository, ...(existingWorktree === undefined ? {} : { existingWorktree }), snapshot };
}

/**
 * A `worktree ps` answer with only the rows this server asks for. An honest Orca never sends more
 * than `--limit` (it cuts a page to the limit, `selectHostBalancedPage` in
 * `src/shared/execution-host/host-balanced-listing-page.ts` at the pinned commit); an answer cut
 * here reads as cut short, so a worktree past the cut is never reported as missing.
 *
 * @param answer - A `worktree ps` answer.
 * @returns The answer with at most `WORKTREE_PS_READ_LIMIT` rows, `truncated` when it was cut.
 */
export function withRowsAskedFor(answer: WorktreePsAnswer): WorktreePsAnswer {
  if (answer.worktrees.length <= WORKTREE_PS_READ_LIMIT) {
    return answer;
  }
  const worktrees = answer.worktrees.slice(0, WORKTREE_PS_READ_LIMIT);
  return { ...answer, worktrees, truncated: true };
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

/** A `read` operation's answer, or its failure as an error that says nothing was started. */
async function readOrRefuse<Answer>(pending: Promise<GatedOutcome<Answer>>): Promise<Answer> {
  const outcome = await pending;
  if (outcome.status !== "succeeded") {
    throw toolErrorFromCheckRefusal(outcome, NOTHING_STARTED_SENTENCE);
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
  const outcome = await callGated(request.caller, {
    target,
    operation: AGENT_MODELS_OPERATION,
    input: { flags },
  });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromActingCheckRefusal(outcome, MODEL_CHECK_WORDS);
  }
  const found = outcome.answer.models.find((candidate) => candidate.id === model);
  if (found === undefined) {
    throw modelRefusal("The agent offers no model with that id on the target.", target);
  }
  // When Orca could not learn the model's efforts, it lists none; the launch then judges.
  if (effort !== undefined && found.effortsKnown !== false && !found.efforts?.includes(effort)) {
    throw modelRefusal("That model does not offer that effort.", target);
  }
}

/** A refusal after the model check ran: it may have started the agent's CLI on the target. */
function modelRefusal(message: string, target: Target): ToolError {
  const { mayHaveRun, notDone } = MODEL_CHECK_WORDS;
  return new ToolError({
    code: "model_not_available",
    message: `${message} ${mayHaveRun} ${notDone}`,
    target: target.name,
    retryable: false,
    effect: "partial",
  });
}

/** A refusal before the model check, when only reads have run. */
function refusal(code: ToolErrorCode, message: string, target: Target): ToolError {
  return new ToolError({
    code,
    message: `${message} ${NOTHING_STARTED_SENTENCE}`,
    target: target.name,
    retryable: false,
    effect: "none",
  });
}
