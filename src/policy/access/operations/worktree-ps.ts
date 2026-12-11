/**
 * `orca worktree ps`: every worktree on a target with its status, linked issue and pull request,
 * and the agents in it, in one call. A curated operation (see the developer note at the top of
 * `curated-operation.ts`); `orca_worktree_list` reads it, and so can any later tool that needs
 * the inventory.
 *
 * Only `--limit` is allowed. `--since` is never passed: it makes the CLI dial this machine's other
 * saved pairings and drops the address annotations (`src/cli/workspaces/worktree-ps.ts:24-35`,
 * pinned release). `--agent-wait` is left out because it reads every agent's screen.
 *
 * The schema names only what the tools read; every other field of the answer is ignored. That
 * includes the fields the CLI adds on this machine (`environment`, `address`, and
 * `hostScope.omittedHostSelectors`), which name this machine's saved pairings.
 *
 * Orca reference (pinned commit): `RuntimeWorktreePsResult`, `RuntimeWorktreePsSummary` and
 * `RuntimeWorktreeAgentRow` in `src/shared/worktree/catalog/runtime-worktree-contracts.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { CuratedOperation } from "../curated-operation.js";

/**
 * Rows asked of Orca per target. Orca's own default is 200; this is higher so a listing filtered
 * by repository on this side is complete on all but the largest machines. A longer listing is
 * reported as incomplete (see {@link isWorktreeListingComplete}).
 */
export const WORKTREE_PS_READ_LIMIT = 1000;

/** One agent in a worktree: only its kind, state and clock. Never what it said or was asked. */
const AgentRowSchema = z.object({
  /** For example `claude` or `codex`; Orca accepts custom names, and `null` when unknown. */
  agentType: z.string().nullable(),
  /** For example `working`, `blocked`, `waiting` or `done`. */
  state: z.string(),
  /** Last change, in milliseconds since the epoch. */
  updatedAt: z.number(),
});

/** A linked pull request. Older hosts send only the number and state. */
const LinkedPullRequestSchema = z.object({
  number: z.number(),
  state: z.string(),
  title: z.string().optional(),
});

/** One worktree row. */
const WorktreePsRowSchema = z.object({
  /** Orca's id: `<repoId>::<path>`. */
  worktreeId: z.string(),
  repoId: z.string(),
  /** The repository's display name. */
  repo: z.string(),
  path: z.string(),
  /** The checked-out ref, for example `refs/heads/main`. */
  branch: z.string(),
  /** The worktree's title in Orca. */
  displayName: z.string(),
  isArchived: z.boolean(),
  isMainWorktree: z.boolean(),
  linkedIssue: z.number().nullable(),
  linkedPR: LinkedPullRequestSchema.nullable(),
  liveTerminalCount: z.number(),
  /** Absent on older hosts; 0 when Orca has seen no activity. */
  lastActivityAt: z.number().optional(),
  /** `active`, `working`, `permission`, `done` or `inactive` at the pinned release. */
  status: z.string(),
  agents: z.array(AgentRowSchema),
});

/** Which execution hosts behind the target's runtime a listing covers (`worktree ps`, `agent list`). */
export const HostScopeSchema = z.object({
  hostIds: z.array(z.string()),
  omittedHostIds: z.array(z.string()),
});

/** The part of `worktree ps --json` the tools read. */
export const WorktreePsAnswerSchema = z.object({
  worktrees: z.array(WorktreePsRowSchema),
  totalCount: z.number(),
  /** True when Orca cut the listing at the limit. */
  truncated: z.boolean(),
  /** Absent from hosts too old to say which hosts they list. */
  hostScope: HostScopeSchema.optional(),
});

/** A parsed `worktree ps` answer. */
export type WorktreePsAnswer = z.infer<typeof WorktreePsAnswerSchema>;
/** One parsed worktree row. */
export type WorktreePsRow = WorktreePsAnswer["worktrees"][number];

/** A whole number of rows, as `--limit` takes it. */
const ROW_LIMIT_PATTERN = /[1-9][0-9]{0,5}/;

/** `worktree ps`, with `--limit` only. */
export const WORKTREE_PS_OPERATION: CuratedOperation<WorktreePsAnswer> = {
  address: parseOperationAddress("cli:worktree ps"),
  positionals: [],
  flags: { limit: { kind: "value", pattern: ROW_LIMIT_PATTERN } },
  answer: WorktreePsAnswerSchema,
};

/** The `runtime:` prefix of a paired runtime's execution host id. */
const RUNTIME_HOST_PREFIX = "runtime:";

/** What {@link isWorktreeListingComplete} reads: a listing's cut flag and host scope. */
export interface ListingScope {
  readonly truncated: boolean;
  readonly hostScope?: z.infer<typeof HostScopeSchema>;
}

/**
 * Whether a listing holds every row the target's runtime is responsible for: Orca did not cut
 * it, and every host it left out is another paired runtime (which this server reaches as a
 * target of its own, if at all). A host that does not report its scope cannot claim one. Reads
 * `worktree ps` and `agent list` answers alike: both carry the same two fields.
 *
 * Orca reference (pinned commit): `hostScopeCensusIsComplete` in
 * `src/shared/execution-host/runtime-listing-host-scope.ts`.
 *
 * @param answer - A parsed `worktree ps` or `agent list` answer.
 * @returns True when the listing is complete.
 */
export function isWorktreeListingComplete(answer: ListingScope): boolean {
  if (answer.truncated || answer.hostScope === undefined) {
    return false;
  }
  return answer.hostScope.omittedHostIds.every((hostId) => hostId.startsWith(RUNTIME_HOST_PREFIX));
}

/**
 * One agent row of `worktree ps` as the agent inventory reads it: the details `agent list` does
 * not carry. Only `paneKey` is required; every other field is absent from older hosts.
 *
 * Orca reference (pinned commit): `RuntimeWorktreeAgentRow` in
 * `src/shared/worktree/catalog/runtime-worktree-contracts.ts`; `address` is the terminal handle
 * for a terminal agent and an `orca_session_id:` address for a chat (`agentAddress` in
 * `src/main/runtime/workspaces/process-listing/runtime-worktree-agent-rows.ts`).
 */
export const WorktreeAgentDetailsSchema = z.object({
  /** The pane the agent runs in; the same key `agent list` gives the row. */
  paneKey: z.string(),
  address: z.string().optional(),
  orcaSessionId: z.string().nullable().optional(),
  /** Present (`true`) only when a connected terminal process backs the row. */
  hasLivePty: z.boolean().optional(),
  /** The program's own terminal status (OSC 7501): `blocked` with a `kind` at a prompt. */
  programStatus: z.object({ state: z.string(), kind: z.string().optional() }).optional(),
  /** The main agent's last turn: `outcome` is `success`, `failure` or `cancellation`. */
  mainAgent: z.object({ outcome: z.string().optional() }).optional(),
  /** When the row's current state began, in milliseconds since the epoch. */
  stateStartedAt: z.number().optional(),
});

/** One parsed agent row of `worktree ps`. */
export type WorktreeAgentDetails = z.infer<typeof WorktreeAgentDetailsSchema>;

/**
 * The part of `worktree ps --json` the agent inventory reads. Agent rows are kept unparsed here
 * and read one at a time with {@link WorktreeAgentDetailsSchema}, so one row a newer Orca shapes
 * differently loses only its own details.
 */
export const WorktreeAgentsAnswerSchema = z.object({
  worktrees: z.array(z.object({ agents: z.array(z.unknown()) })),
  truncated: z.boolean(),
  hostScope: HostScopeSchema.optional(),
});

/** A parsed `worktree ps` answer, as the agent inventory reads it. */
export type WorktreeAgentsAnswer = z.infer<typeof WorktreeAgentsAnswerSchema>;

/**
 * `worktree ps` read for the agents' details (terminal handle, liveness, terminal status), with
 * `--limit` only, like {@link WORKTREE_PS_OPERATION}.
 */
export const WORKTREE_AGENTS_OPERATION: CuratedOperation<WorktreeAgentsAnswer> = {
  address: WORKTREE_PS_OPERATION.address,
  positionals: [],
  flags: WORKTREE_PS_OPERATION.flags,
  answer: WorktreeAgentsAnswerSchema,
};
