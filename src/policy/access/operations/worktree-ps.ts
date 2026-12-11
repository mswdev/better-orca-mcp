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

/** Which execution hosts behind the target's runtime the listing covers. */
const HostScopeSchema = z.object({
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

/**
 * Whether a listing holds every worktree the target's runtime is responsible for: Orca did not
 * cut it, and every host it left out is another paired runtime (which this server reaches as a
 * target of its own, if at all). A host that does not report its scope cannot claim one.
 *
 * Orca reference (pinned commit): `hostScopeCensusIsComplete` in
 * `src/shared/execution-host/runtime-listing-host-scope.ts`.
 *
 * @param answer - A parsed `worktree ps` answer.
 * @returns True when the listing is complete.
 */
export function isWorktreeListingComplete(answer: WorktreePsAnswer): boolean {
  if (answer.truncated || answer.hostScope === undefined) {
    return false;
  }
  return answer.hostScope.omittedHostIds.every((hostId) => hostId.startsWith(RUNTIME_HOST_PREFIX));
}
