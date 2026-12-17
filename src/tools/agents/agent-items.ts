import { z } from "zod";
import type { InventoryListing } from "../../policy/access/agents/agent-inventory.js";
import type { AgentRecord } from "../../policy/access/agents/agent-record.js";
import {
  AGENT_STATES,
  BLOCKED_ON_VALUES,
  TURN_OUTCOMES,
} from "../../policy/access/agents/agent-state.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import {
  boundMultilineText,
  boundText,
  toKeyword,
  toUntrustedIdentifier,
} from "../../policy/access/untrusted-text.js";
import { redactContentText, redactLines } from "../../redaction.js";
import { ToolErrorDetailsSchema, toolErrorFromRefusal } from "../_shared/tool-error.js";

/**
 * How the agent tools report an agent and a target's listing. An agent's title, workspace and
 * last message are written by the agent or the target's Orca: they go under `untrusted`, with
 * secrets removed, control characters replaced and a length bound.
 */

/** The longest last message `orca_agent_list` returns, in characters. */
export const MAX_LISTED_LAST_MESSAGE_LENGTH = 512;
/** The longest title or workspace name returned, in characters. */
export const MAX_LISTED_NAME_LENGTH = 256;

/** The agent reference, which callers pass back. */
export const AgentReferenceSchema = z
  .string()
  .describe(
    "The agent's reference: pass it, with its target, to orca_agent_read. Absent when Orca gives no way to address the agent.",
  );

/** One agent. */
export const AgentItemSchema = z.object({
  target: z.string().describe("The target the agent is on."),
  agent: AgentReferenceSchema.optional(),
  kind: z
    .enum(["chat", "terminal", "unknown"])
    .describe("`chat`: an Orca chat; `terminal`: an agent CLI in a terminal."),
  agentType: z.string().describe("The agent CLI, for example `claude` or `codex`."),
  state: z
    .enum(AGENT_STATES)
    .describe(
      "`working`, `waiting_for_user` (it needs a person), `done` (its turn ended) or `unknown` (a state this server does not know).",
    ),
  orcaState: z.string().describe("Orca's own word for the state."),
  blockedOn: z
    .enum(BLOCKED_ON_VALUES)
    .optional()
    .describe("What an agent waiting for a person waits for, when Orca says."),
  lastTurnOutcome: z
    .enum(TURN_OUTCOMES)
    .optional()
    .describe("How a done agent's last turn ended, when Orca says."),
  hostsLiveAgent: z
    .boolean()
    .describe(
      "Orca reports a live agent: a chat that is open, or an agent CLI whose terminal is connected.",
    ),
  hasConversation: z
    .boolean()
    .describe("Orca has named its conversation, so orca_agent_read can read its history."),
  updatedAt: z.number().describe("Last change, in milliseconds since the epoch."),
  stateStartedAt: z
    .number()
    .optional()
    .describe("When its current state began, in milliseconds since the epoch."),
  untrusted: z.object({
    worktreeId: z
      .string()
      .optional()
      .describe(
        "Orca's id of the agent's worktree, as orca_worktree_list gives it; absent when it holds text this server does not pass on.",
      ),
    workspace: z.string().describe("The worktree's title in Orca."),
    repository: z.string().optional(),
    title: z.string().nullable().describe("The conversation's title."),
    lastMessage: z.string().nullable().describe("The last thing the agent said, cut short."),
  }),
});

/** One agent as the tools report it. */
export type AgentItem = z.infer<typeof AgentItemSchema>;

/** How one target's listing went. */
export const TargetAgentsSchema = z.object({
  name: z.string(),
  listed: z.boolean().describe("The target answered."),
  complete: z
    .boolean()
    .optional()
    .describe("Orca listed every agent on the target; false when it cut the listing short."),
  livenessKnown: z
    .boolean()
    .optional()
    .describe(
      "Orca's terminal details were read for every agent. When false, a terminal agent without them is reported not live.",
    ),
  unreadableCount: z
    .number()
    .int()
    .optional()
    .describe("Agents left out because this server could not read how Orca described them."),
  matchingCount: z.number().int().optional().describe("Agents on this target that match."),
  error: ToolErrorDetailsSchema.optional().describe("Why the target could not be listed."),
});

/** One target's listing as the tools report it. */
export type TargetAgents = z.infer<typeof TargetAgentsSchema>;

/**
 * Untrusted text, with secrets removed and control characters replaced, cut to a length.
 *
 * @param value - Text from the target.
 * @param maxLength - The most characters to return.
 * @returns The text, safe to show as data.
 */
export function toUntrustedTextWithin(value: string, maxLength: number): string {
  return boundText(redactContentText(value), maxLength);
}

/**
 * Untrusted text of several lines, such as a message's body, with secrets removed from the text as
 * Orca sent it, its line feeds kept and every other control character and each Unicode line or
 * paragraph separator replaced, one for one, then cut to a length. A carriage return, even one
 * before a line feed, is replaced too.
 *
 * @param value - Text from the target.
 * @param maxLength - The most characters to return; a kept line feed counts as one.
 * @returns The text, safe to show as data.
 * @example toUntrustedMultilineTextWithin("one\r\ntwo", 100) // "one\ufffd\ntwo"
 */
export function toUntrustedMultilineTextWithin(value: string, maxLength: number): string {
  return boundMultilineText(redactContentText(value), maxLength);
}

/**
 * Untrusted rows of one text, such as the rows of a terminal screen, with secrets removed across
 * the row breaks (a link wrapped over several rows goes from each), control characters replaced,
 * and each row cut to a length after redaction.
 *
 * @param lines - Consecutive rows from the target.
 * @param maxLength - The most characters to return in each row.
 * @returns One row for each line, safe to show as data.
 */
export function toUntrustedLinesWithin(lines: readonly string[], maxLength: number): string[] {
  return redactLines(lines, "content").map((line) => boundText(line, maxLength));
}

/**
 * One agent as the tools report it.
 *
 * @param record - The inventory's row.
 * @returns The item.
 */
export function toAgentItem(record: AgentRecord): AgentItem {
  return {
    target: record.target,
    ...(record.reference === undefined ? {} : { agent: record.reference }),
    kind: record.kind,
    agentType: toKeyword(record.agentType),
    state: record.state,
    orcaState: toKeyword(record.orcaState),
    ...(record.blockedOn === undefined ? {} : { blockedOn: record.blockedOn }),
    ...(record.lastTurnOutcome === undefined ? {} : { lastTurnOutcome: record.lastTurnOutcome }),
    hostsLiveAgent: record.hostsLiveAgent,
    hasConversation: record.hasConversation,
    updatedAt: record.updatedAt,
    ...(record.stateStartedAt === undefined ? {} : { stateStartedAt: record.stateStartedAt }),
    untrusted: untrustedFieldsOf(record),
  };
}

/**
 * How one target's listing went, without its agents.
 *
 * @param outcome - The target's inventory outcome, its rows already shaped or not.
 * @param matchingCount - How many of its agents match, when it was listed.
 * @returns The listing.
 */
export function toTargetAgents(
  outcome: GatedOutcome<InventoryListing<unknown>>,
  matchingCount: number,
): TargetAgents {
  const name = outcome.target;
  if (outcome.status !== "succeeded") {
    const { target: _target, ...error } = toolErrorFromRefusal(outcome).details;
    return { name, listed: false, error };
  }
  const { isComplete, unreadableCount, details } = outcome.answer;
  return {
    name,
    listed: true,
    complete: isComplete,
    livenessKnown: details.read && details.isComplete,
    ...(unreadableCount === 0 ? {} : { unreadableCount }),
    matchingCount,
  };
}

/** The record's text from the target, under `untrusted`. */
function untrustedFieldsOf(record: AgentRecord): AgentItem["untrusted"] {
  const worktreeId = toUntrustedIdentifier(record.worktreeId);
  const { title, lastMessage, repository } = record;
  return {
    ...(worktreeId === undefined ? {} : { worktreeId }),
    workspace: toUntrustedTextWithin(record.workspace, MAX_LISTED_NAME_LENGTH),
    ...(repository === undefined
      ? {}
      : { repository: toUntrustedTextWithin(repository, MAX_LISTED_NAME_LENGTH) }),
    title: title === null ? null : toUntrustedTextWithin(title, MAX_LISTED_NAME_LENGTH),
    lastMessage:
      lastMessage === null
        ? null
        : toUntrustedTextWithin(lastMessage, MAX_LISTED_LAST_MESSAGE_LENGTH),
  };
}
