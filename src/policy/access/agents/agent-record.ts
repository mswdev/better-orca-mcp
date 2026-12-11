import type { TargetName } from "../../../fleet/target.js";
import type { AgentListRow } from "../operations/agent-list.js";
import { isOrcaSessionId, isTerminalHandle } from "../operations/orca-identifiers.js";
import type { WorktreeAgentDetails } from "../operations/worktree-ps.js";
import { type AgentReference, formatAgentReference } from "./agent-reference.js";
import {
  type AgentKind,
  type AgentState,
  type BlockedOn,
  type TurnOutcome,
  toAgentKind,
  toAgentState,
  toBlockedOn,
  toTurnOutcome,
} from "./agent-state.js";

/**
 * One agent as the inventory reports it, typed. Its text fields (`workspace`, `title`,
 * `lastMessage`, `worktreeId`) are what the target's Orca and its agents wrote: untrusted. They
 * are cut to a bound here, and each tool marks them untrusted when it builds its output.
 */
export interface AgentRecord {
  /** The target the agent is on. */
  readonly target: TargetName;
  /** What a caller passes back to name the agent; absent when Orca gives no way to address it. */
  readonly reference?: string;
  readonly kind: AgentKind;
  /** The agent CLI as Orca names it, for example `claude`; `null` when Orca does not know. */
  readonly agentType: string | null;
  /** The state in this server's words. */
  readonly state: AgentState;
  /** Orca's own state word, kept beside {@link state}. */
  readonly orcaState: string;
  /** What it waits for, when it waits for a person and Orca says what for. */
  readonly blockedOn?: BlockedOn;
  /** How its last turn ended, when it is done and Orca says. */
  readonly lastTurnOutcome?: TurnOutcome;
  /**
   * Orca reports it as hosting a live agent: for a terminal agent, a connected terminal process;
   * for a chat, its listing (Orca removes a closed chat). False when Orca does not say.
   */
  readonly hostsLiveAgent: boolean;
  /** Orca has named its conversation, so its history can be read; false for a terminal agent that has not reported yet. */
  readonly hasConversation: boolean;
  /** Orca's id of its worktree. */
  readonly worktreeId: string;
  /** Its worktree's title. */
  readonly workspace: string;
  /** Its repository's name; absent for folder workspaces. */
  readonly repository?: string;
  /** Its conversation's title. */
  readonly title: string | null;
  /** The last thing it said, cut to {@link MAX_LAST_MESSAGE_LENGTH}. */
  readonly lastMessage: string | null;
  /** Last change, in milliseconds since the epoch. */
  readonly updatedAt: number;
  /** When its current state began, in milliseconds since the epoch, when Orca says. */
  readonly stateStartedAt?: number;
}

/** The ids Orca's commands take for one agent, all from Orca's own answers. */
export interface AgentSelectors {
  /** For `agent read` and `agent send`: present when Orca has named the conversation. */
  readonly orcaSessionId?: string;
  /** For mail and terminal input: present for a terminal agent in a live terminal. */
  readonly terminalHandle?: string;
}

/** One inventory row with the ids that address it. */
export interface InventoryEntry {
  readonly record: AgentRecord;
  readonly selectors: AgentSelectors;
}

/** The longest `lastMessage` kept, in UTF-16 code units. */
export const MAX_LAST_MESSAGE_LENGTH = 1000;
/** The longest title or workspace name kept, in UTF-16 code units. */
export const MAX_NAME_LENGTH = 256;

/** The first code unit of a UTF-16 surrogate pair, which must not be cut from its pair. */
const HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

/**
 * Builds one inventory entry from an `agent list` row and, when `worktree ps` matched it, that
 * row's details.
 *
 * @param target - The target the row came from.
 * @param row - The `agent list` row.
 * @param details - The matching `worktree ps` agent row, or `undefined` when none matched.
 * @returns The record and its selectors.
 */
export function buildInventoryEntry(
  target: TargetName,
  row: AgentListRow,
  details: WorktreeAgentDetails | undefined,
): InventoryEntry {
  const kind = toAgentKind(row.kind);
  const selectors = selectorsOf(kind, row, details);
  const reference = referenceOf(selectors);
  const record: AgentRecord = {
    target,
    ...(reference === undefined ? {} : { reference: formatAgentReference(reference) }),
    kind,
    agentType: row.agent,
    ...stateOf(kind, row, details),
    hostsLiveAgent: kind === "chat" || selectors.terminalHandle !== undefined,
    hasConversation: selectors.orcaSessionId !== undefined,
    worktreeId: row.worktreeId,
    ...textFieldsOf(row),
    updatedAt: row.updatedAt,
    ...(details?.stateStartedAt === undefined ? {} : { stateStartedAt: details.stateStartedAt }),
  };
  return { record, selectors };
}

/**
 * Whether a `worktree ps` agent row describes the same agent as an `agent list` row with the
 * same pane: a pane outlives its agent, so a row that names a different conversation is another
 * agent's. A host too old to send `orcaSessionId` is matched on the pane alone.
 *
 * @param row - The `agent list` row.
 * @param details - A `worktree ps` agent row with the same pane key.
 * @returns True when the details belong to the row's agent.
 */
export function describesSameAgent(row: AgentListRow, details: WorktreeAgentDetails): boolean {
  return details.orcaSessionId === undefined || details.orcaSessionId === row.orcaSessionId;
}

/**
 * Cuts text to a length without splitting a surrogate pair.
 *
 * @param value - The text.
 * @param maxLength - The most UTF-16 code units to keep.
 * @returns The text, or its first `maxLength` code units (one fewer if a pair would split).
 */
export function cutText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }
  return value.slice(0, maxLength).replace(HIGH_SURROGATE, "");
}

/** The fields Orca and the agent wrote, each cut to its bound. */
function textFieldsOf(
  row: AgentListRow,
): Pick<AgentRecord, "workspace" | "repository" | "title" | "lastMessage"> {
  const { repo, title, lastAssistantMessage } = row;
  return {
    workspace: cutText(row.workspace, MAX_NAME_LENGTH),
    ...(repo === undefined ? {} : { repository: cutText(repo, MAX_NAME_LENGTH) }),
    title: title === null ? null : cutText(title, MAX_NAME_LENGTH),
    lastMessage:
      lastAssistantMessage === null ? null : cutText(lastAssistantMessage, MAX_LAST_MESSAGE_LENGTH),
  };
}

/** The ids Orca's commands take for the agent, each only when it has its strict shape. */
function selectorsOf(
  kind: AgentKind,
  row: AgentListRow,
  details: WorktreeAgentDetails | undefined,
): AgentSelectors {
  const orcaSessionId =
    row.orcaSessionId !== null && isOrcaSessionId(row.orcaSessionId)
      ? row.orcaSessionId
      : undefined;
  const handle = details?.hasLivePty === true ? details.address : undefined;
  const terminalHandle =
    kind === "terminal" && handle !== undefined && isTerminalHandle(handle) ? handle : undefined;
  return {
    ...(orcaSessionId === undefined ? {} : { orcaSessionId }),
    ...(terminalHandle === undefined ? {} : { terminalHandle }),
  };
}

/** The agent's reference: by session when Orca named it, else by its live terminal's handle. */
function referenceOf(selectors: AgentSelectors): AgentReference | undefined {
  if (selectors.orcaSessionId !== undefined) {
    return { form: "session", orcaSessionId: selectors.orcaSessionId };
  }
  if (selectors.terminalHandle !== undefined) {
    return { form: "terminal", terminalHandle: selectors.terminalHandle };
  }
  return undefined;
}

/** The state fields: this server's word, Orca's, what it waits for and how its last turn went. */
function stateOf(
  kind: AgentKind,
  row: AgentListRow,
  details: WorktreeAgentDetails | undefined,
): Pick<AgentRecord, "state" | "orcaState" | "blockedOn" | "lastTurnOutcome"> {
  const state = toAgentState(row.state);
  const blockedOn = toBlockedOn({
    kind,
    orcaState: row.state,
    ...(details?.programStatus === undefined ? {} : { programStatus: details.programStatus }),
  });
  const lastTurnOutcome = toTurnOutcome(state, details?.mainAgent?.outcome);
  return {
    state,
    orcaState: row.state,
    ...(blockedOn === undefined ? {} : { blockedOn }),
    ...(lastTurnOutcome === undefined ? {} : { lastTurnOutcome }),
  };
}
