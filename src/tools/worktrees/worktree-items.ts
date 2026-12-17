import { z } from "zod";
import type { TargetName } from "../../fleet/target.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import {
  isWorktreeListingComplete,
  WORKTREE_PS_READ_LIMIT,
  type WorktreePsAnswer,
  type WorktreePsRow,
} from "../../policy/access/operations/worktree-ps.js";
import {
  toKeyword,
  toUntrustedIdentifier,
  toUntrustedText,
} from "../../policy/access/untrusted-text.js";
import { ToolErrorDetailsSchema, toolErrorFromRefusal } from "../_shared/tool-error.js";

/**
 * How `orca_worktree_list` reports a worktree and a target's listing. Only what a client needs
 * to find and follow a worktree is passed on: never an agent's prompt, its last message, its
 * tool input or a terminal preview, which can hold anything a terminal printed.
 */

/** One agent working in a worktree. */
const AgentSchema = z.object({
  agentType: z.string().describe("The kind of agent, for example `claude` or `codex`."),
  state: z.string().describe("`working`, `blocked`, `waiting` or `done` (or `unknown`)."),
  updatedAt: z.number().describe("When its state last changed, in milliseconds since the epoch."),
});

/** One worktree. */
export const WorktreeItemSchema = z.object({
  target: z.string().describe("The target the worktree is on."),
  status: z
    .string()
    .describe(
      "`working` (an agent is busy), `permission` (an agent waits for approval), `done`, `active` or `inactive`.",
    ),
  isMainWorktree: z
    .boolean()
    .describe("The repository's main checkout rather than a linked worktree."),
  isArchived: z.boolean(),
  linkedIssue: z.number().nullable().describe("The linked issue number, if any."),
  linkedPullRequest: z
    .object({ number: z.number(), state: z.string() })
    .nullable()
    .describe(
      "The linked pull request, if any; state is for example `open`, `merged` or `closed`.",
    ),
  liveTerminalCount: z.number().describe("Terminals running in the worktree."),
  lastActivityAt: z
    .number()
    .optional()
    .describe("Last activity, in milliseconds since the epoch; 0 for none."),
  agents: z.array(AgentSchema),
  untrusted: z.object({
    worktreeId: z
      .string()
      .optional()
      .describe(
        "Orca's id of the worktree, which other tools take with its target; absent when it holds text this server does not pass on.",
      ),
    repoId: z
      .string()
      .optional()
      .describe(
        "Orca's id of the worktree's repository; absent when it holds text this server does not pass on.",
      ),
    repository: z.string().describe("The repository's name."),
    path: z.string().describe("The worktree's directory on the target."),
    branch: z.string().describe("The checked-out ref, for example `refs/heads/main`."),
    title: z.string().describe("The worktree's title in Orca."),
    pullRequestTitle: z.string().optional(),
  }),
});

/** How one target's listing went. */
export const TargetListingSchema = z.object({
  name: z.string(),
  listed: z.boolean().describe("The target answered."),
  complete: z
    .boolean()
    .optional()
    .describe("The target's answer holds every worktree it manages; false when it was cut short."),
  matchingCount: z
    .number()
    .int()
    .optional()
    .describe("Worktrees on this target that match the filter."),
  error: ToolErrorDetailsSchema.optional().describe("Why the target could not be listed."),
});

/** One worktree as the tool reports it. */
export type WorktreeItem = z.infer<typeof WorktreeItemSchema>;
/** One target's listing as the tool reports it. */
export type TargetListing = z.infer<typeof TargetListingSchema>;

/** One target's part of the result: its listing, and its matching worktrees in Orca's order. */
export interface TargetWorktrees {
  readonly listing: TargetListing;
  readonly items: readonly WorktreeItem[];
}

/** One target's answer as the tool shows it: whether Orca listed every worktree, and the matches. */
export interface MatchingWorktrees {
  readonly complete: boolean;
  readonly items: readonly WorktreeItem[];
}

/**
 * Shapes one target's `worktree ps` answer: its worktrees of the repository asked, as items. Only
 * the first `WORKTREE_PS_READ_LIMIT` rows are read, the most this server asks for, before the
 * repository filter and before any row is shaped: an honest Orca never sends more (it cuts a page
 * to the limit, `selectHostBalancedPage` in
 * `src/shared/execution-host/host-balanced-listing-page.ts` at the pinned commit), and a listing
 * cut here is reported as not complete.
 *
 * @param answer - The target's answer.
 * @param target - The target that gave it.
 * @param repository - Keep only worktrees of this repository (name or id, exactly).
 * @returns Whether the listing is complete, and the matching worktrees in Orca's order.
 */
export function toMatchingWorktrees(
  answer: WorktreePsAnswer,
  target: TargetName,
  repository: string | undefined,
): MatchingWorktrees {
  const { worktrees } = answer;
  const received = worktrees.slice(0, WORKTREE_PS_READ_LIMIT);
  const rows = received.filter((row) => isInRepository(row, repository));
  const isCut = received.length < worktrees.length;
  const complete = !isCut && isWorktreeListingComplete(answer);
  const items = rows.map((row) => toWorktreeItem(target, row));
  return { complete, items };
}

/**
 * Reads one target's outcome, its answer already shaped by {@link toMatchingWorktrees}.
 *
 * @param outcome - The outcome for one target.
 * @returns The target's listing and its matching worktrees; none when the call was refused.
 */
export function toTargetWorktrees(outcome: GatedOutcome<MatchingWorktrees>): TargetWorktrees {
  const name = outcome.target;
  if (outcome.status !== "succeeded") {
    const { target: _target, ...error } = toolErrorFromRefusal(outcome).details;
    return { listing: { name, listed: false, error }, items: [] };
  }
  const { complete, items } = outcome.answer;
  return { listing: { name, listed: true, complete, matchingCount: items.length }, items };
}

/** Whether a row belongs to the repository asked for; every row does when none was. */
function isInRepository(row: WorktreePsRow, repository: string | undefined): boolean {
  return repository === undefined || row.repo === repository || row.repoId === repository;
}

/** One row as the tool reports it: words as keywords, machine text as untrusted text. */
function toWorktreeItem(target: TargetName, row: WorktreePsRow): WorktreeItem {
  return {
    target,
    status: toKeyword(row.status),
    isMainWorktree: row.isMainWorktree,
    isArchived: row.isArchived,
    linkedIssue: row.linkedIssue,
    linkedPullRequest:
      row.linkedPR === null
        ? null
        : { number: row.linkedPR.number, state: toKeyword(row.linkedPR.state) },
    liveTerminalCount: row.liveTerminalCount,
    ...(row.lastActivityAt === undefined ? {} : { lastActivityAt: row.lastActivityAt }),
    agents: row.agents.map((agent) => ({
      agentType: toKeyword(agent.agentType),
      state: toKeyword(agent.state),
      updatedAt: agent.updatedAt,
    })),
    untrusted: untrustedFields(row),
  };
}

/** The row's machine text: ids that embed a path, names, paths, branches and titles. */
function untrustedFields(row: WorktreePsRow): WorktreeItem["untrusted"] {
  const pullRequestTitle = row.linkedPR?.title;
  const worktreeId = toUntrustedIdentifier(row.worktreeId);
  const repoId = toUntrustedIdentifier(row.repoId);
  return {
    ...(worktreeId === undefined ? {} : { worktreeId }),
    ...(repoId === undefined ? {} : { repoId }),
    repository: toUntrustedText(row.repo),
    path: toUntrustedText(row.path),
    branch: toUntrustedText(row.branch),
    title: toUntrustedText(row.displayName),
    ...(pullRequestTitle === undefined
      ? {}
      : { pullRequestTitle: toUntrustedText(pullRequestTitle) }),
  };
}
