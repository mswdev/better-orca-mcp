/**
 * `orca agent list`: every agent on a target, chats and terminal agents alike, with its kind,
 * state, title and last message, in one call. A curated operation (see the developer note at the
 * top of `curated-operation.ts`); the agent inventory (`policy/access/agents/`) reads it.
 *
 * No flag is allowed. `--worktree` takes a selector the CLI resolves on this machine (`active`,
 * `current`, a path), and `--state` only filters, so the inventory filters on this side instead.
 *
 * Orca reference (pinned commit): the `agent list` handler in
 * `src/cli/agents/agent-conversations.ts`, the `agent.list` method in
 * `src/main/runtime/rpc/methods/agent-conversations/agent-conversation-methods.ts` (it reads up to
 * 10,000 worktrees, hidden ones included), `projectAgentConversationList` in
 * `src/main/runtime/agent-conversations/agent-conversation-list.ts`, and `AgentConversationRow`
 * in `src/shared/agent-conversations/agent-conversation-contracts.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { CuratedOperation } from "../curated-operation.js";
import { HostScopeSchema } from "./worktree-ps.js";

/**
 * One `agent list` row. Words Orca defines (`kind`, `state`) are read as plain strings, so a
 * value a newer Orca adds is kept and judged by the inventory rather than failing the row.
 */
export const AgentListRowSchema = z.object({
  /** Orca's id of the conversation; `null` for a terminal agent Orca has not named yet. */
  orcaSessionId: z.string().nullable(),
  /** `chat` or `terminal` at the pinned release. */
  kind: z.string(),
  /** The agent CLI, for example `claude`; `null` when unknown. */
  agent: z.string().nullable(),
  /** `working`, `blocked`, `waiting` or `done` at the pinned release. */
  state: z.string(),
  /** Orca's id of the worktree: `<repoId>::<path>`. */
  worktreeId: z.string(),
  /** The worktree's title in Orca. */
  workspace: z.string(),
  /** The repository's name; absent for folder workspaces. */
  repo: z.string().optional(),
  /** The pane the agent runs in, the key `worktree ps` gives the same row. */
  paneKey: z.string(),
  title: z.string().nullable(),
  lastAssistantMessage: z.string().nullable(),
  /** Last change, in milliseconds since the epoch. */
  updatedAt: z.number(),
});

/** One parsed `agent list` row. */
export type AgentListRow = z.infer<typeof AgentListRowSchema>;

/**
 * The part of `agent list --json` the inventory reads. Rows are kept unparsed here and read one
 * at a time with {@link AgentListRowSchema}, so one row a newer Orca shapes differently is
 * counted as unreadable instead of failing the whole listing.
 */
export const AgentListAnswerSchema = z.object({
  agents: z.array(z.unknown()),
  /** True when the target has more worktrees than Orca checks for one listing. */
  truncated: z.boolean(),
  /** Absent from hosts too old to say which hosts they list. */
  hostScope: HostScopeSchema.optional(),
});

/** A parsed `agent list` answer. */
export type AgentListAnswer = z.infer<typeof AgentListAnswerSchema>;

/** `agent list`, with no flags. */
export const AGENT_LIST_OPERATION: CuratedOperation<AgentListAnswer> = {
  address: parseOperationAddress("cli:agent list"),
  positionals: [],
  flags: {},
  answer: AgentListAnswerSchema,
};
