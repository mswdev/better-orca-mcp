/**
 * The checks `orca_work_start` runs before it creates or launches anything: `repo list` (the
 * repository exists) and `agent installed` (the agent can start), which are `read` operations, and
 * `agent models` (the model and effort exist), which is not: it is classed `exec`, because Orca
 * may start the agent's own CLI on the target to list its models and save that list. Curated
 * operations (see the developer note at the top of `curated-operation.ts`).
 *
 * Orca reference (pinned commit): `repo list` in `src/cli/specs/repo.ts`; `agent installed` and
 * `agent models` in `src/cli/specs/agent-launch.ts`; the recorded answers in
 * `src/test-support/agents/envelopes/`.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation } from "../../curated-operation.js";
import { AGENT_ID_PATTERN, WORKTREE_SELECTOR_PATTERN } from "../flag-patterns.js";

/** One registered repository: its id and the name Orca shows. */
const RepositorySchema = z.object({
  id: z.string(),
  displayName: z.string(),
});

/** The part of `repo list --json` the tools read. */
export const RepoListAnswerSchema = z.object({ repos: z.array(RepositorySchema) });

/** A parsed `repo list` answer. */
export type RepoListAnswer = z.infer<typeof RepoListAnswerSchema>;

/** `repo list`, with no flags. */
export const REPO_LIST_OPERATION: CuratedOperation<RepoListAnswer> = {
  address: parseOperationAddress("cli:repo list"),
  positionals: [],
  flags: {},
  answer: RepoListAnswerSchema,
};

/** One agent CLI the host can start. */
const InstalledAgentSchema = z.object({ id: z.string() });

/** The part of `agent installed --json` the tools read. */
export const AgentInstalledAnswerSchema = z.object({ agents: z.array(InstalledAgentSchema) });

/** A parsed `agent installed` answer. */
export type AgentInstalledAnswer = z.infer<typeof AgentInstalledAnswerSchema>;

/** `agent installed`, with no flags: the target's own host. */
export const AGENT_INSTALLED_OPERATION: CuratedOperation<AgentInstalledAnswer> = {
  address: parseOperationAddress("cli:agent installed"),
  positionals: [],
  flags: {},
  answer: AgentInstalledAnswerSchema,
};

/** One model an agent can use. */
const ModelSchema = z.object({
  id: z.string(),
  /** The reasoning efforts it takes; meaningful only when `effortsKnown` is not false. */
  efforts: z.array(z.string()).optional(),
  /** False when Orca could not learn the model's efforts. */
  effortsKnown: z.boolean().optional(),
});

/** The part of `agent models --json` the tools read. */
export const AgentModelsAnswerSchema = z.object({ models: z.array(ModelSchema) });

/** A parsed `agent models` answer. */
export type AgentModelsAnswer = z.infer<typeof AgentModelsAnswerSchema>;

/**
 * `agent models --agent=<id>`, with `--worktree=id:<worktree id>` for an existing worktree: the
 * catalog can differ by workspace (`modelsDifferByWorkspace` in the recorded answer).
 */
export const AGENT_MODELS_OPERATION: CuratedOperation<AgentModelsAnswer> = {
  address: parseOperationAddress("cli:agent models"),
  positionals: [],
  flags: {
    agent: { kind: "value", pattern: AGENT_ID_PATTERN },
    worktree: { kind: "value", pattern: WORKTREE_SELECTOR_PATTERN },
  },
  answer: AgentModelsAnswerSchema,
};
