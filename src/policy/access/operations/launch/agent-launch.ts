/**
 * The two operations that start an agent: `worktree create --agent` (a new worktree with its
 * agent) and `agent launch` (an agent in an existing worktree). Curated operations (see the
 * developer note at the top of `curated-operation.ts`); `orca_work_start` calls them. Both are
 * `exec`: Orca starts the agent CLI, by default without asking for permission, and a new
 * worktree runs the repository's setup scripts unless `--setup=skip`.
 *
 * Fixed by this server for `worktree create`: `--repo` is always an `id:` selector from
 * `repo list`, `--setup` is always `run` or `skip` (never left to the repository's `ask` policy,
 * which fails remotely), and `--no-parent` is always passed (without it the CLI probes this
 * server's own machine for a parent). `--host`, `--project*`, `--parent-*`, `--activate`,
 * `--run-hooks`, `--base-branch`, links and retries are not allowed. For `agent launch`,
 * `--worktree` is always an `id:` selector from `worktree ps`.
 *
 * Orca reference (pinned commit): `src/cli/specs/worktree-create.ts`, `src/cli/specs/agent-launch.ts`,
 * `readCliAgentLaunch` in `src/cli/agents/agent-launch-request.ts`, and `AgentLaunchResult` in
 * `src/shared/agent-launch/contracts/agent-launch-intent.ts`.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation, FlagRules } from "../../curated-operation.js";
import {
  AGENT_ID_PATTERN,
  EFFORT_PATTERN,
  FREE_TEXT_PATTERN,
  MODEL_ID_PATTERN,
  REPOSITORY_SELECTOR_PATTERN,
  WORKTREE_NAME_PATTERN,
  WORKTREE_SELECTOR_PATTERN,
} from "../flag-patterns.js";

/** What Orca started: a terminal (by handle) or a chat (by session id). Read loosely. */
const LaunchOutcomeSchema = z.object({
  /** `terminal` or `structured` (a chat) at the pinned release. */
  kind: z.string(),
  /** A terminal's handle, or a chat's tab id. */
  handle: z.string().optional(),
  /** A chat's canonical id, which is its Orca session id. */
  sessionId: z.string().optional(),
});

/** Why Orca chose the surface it started. */
const LaunchReceiptSchema = z.object({
  mode: z.string(),
  reason: z.string(),
  detail: z.string(),
});

/** What became of the first prompt. */
const LaunchPromptSchema = z.object({
  /** `journaled`, `handed-to-terminal`, `not-delivered` or `unconfirmed`. */
  outcome: z.string(),
});

/** Orca's launch receipt. */
export const LaunchSchema = z.object({
  outcome: LaunchOutcomeSchema,
  worktreeId: z.string(),
  receipt: LaunchReceiptSchema.optional(),
  prompt: LaunchPromptSchema.optional(),
});

/** A parsed launch receipt. */
export type Launch = z.infer<typeof LaunchSchema>;

/** The worktree `worktree create` made. */
const CreatedWorktreeSchema = z.object({
  id: z.string(),
  branch: z.string(),
  displayName: z.string(),
});

/** The part of `worktree create --agent --json` the tools read. */
export const WorktreeCreateAnswerSchema = z.object({
  /** Absent when the host could not read the new worktree back after the launch. */
  worktree: CreatedWorktreeSchema.optional(),
  launch: LaunchSchema,
});

/** A parsed `worktree create` answer. */
export type WorktreeCreateAnswer = z.infer<typeof WorktreeCreateAnswerSchema>;

/** The flags both launches take: the agent, its surface, prompt, model and effort. */
const AGENT_FLAGS = {
  agent: { kind: "value", pattern: AGENT_ID_PATTERN },
  surface: { kind: "value", pattern: /chat|terminal/ },
  prompt: { kind: "value", pattern: FREE_TEXT_PATTERN },
  model: { kind: "value", pattern: MODEL_ID_PATTERN },
  effort: { kind: "value", pattern: EFFORT_PATTERN },
} as const satisfies FlagRules;

/** `worktree create --repo=id:<id> --name=<name> --setup=run|skip --no-parent --agent=<id> ...`. */
export const WORKTREE_CREATE_OPERATION: CuratedOperation<WorktreeCreateAnswer> = {
  address: parseOperationAddress("cli:worktree create"),
  positionals: [],
  flags: {
    repo: { kind: "value", pattern: REPOSITORY_SELECTOR_PATTERN },
    name: { kind: "value", pattern: WORKTREE_NAME_PATTERN },
    setup: { kind: "value", pattern: /run|skip/ },
    "no-parent": { kind: "switch" },
    ...AGENT_FLAGS,
  },
  answer: WorktreeCreateAnswerSchema,
};

/** `agent launch --worktree=id:<worktree id> --agent=<id> ...`: the answer is the launch itself. */
export const AGENT_LAUNCH_OPERATION: CuratedOperation<Launch> = {
  address: parseOperationAddress("cli:agent launch"),
  positionals: [],
  flags: {
    worktree: { kind: "value", pattern: WORKTREE_SELECTOR_PATTERN },
    ...AGENT_FLAGS,
  },
  answer: LaunchSchema,
};
