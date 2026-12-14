import { z } from "zod";
import {
  toKeyword,
  toUntrustedIdentifier,
  toUntrustedText,
} from "../policy/access/untrusted-text.js";

/**
 * The fields each stream promises, read from Orca's source at the commit in `orca-pin.json` and
 * checked against events recorded from the harness's `orca-ide serve`. Every schema reads only the
 * fields kept and ignores the rest, so a field Orca adds never reaches a client. Text an agent or a
 * person wrote is redacted, cut and kept under `untrusted`; Orca's ids are kept as they are when
 * they hold nothing to redact, and left out when they do; short machine words are kept as words.
 */

/** Keeps a value only when it is there. */
function present<Key extends string, Value>(
  key: Key,
  value: Value | undefined,
): Partial<Record<Key, Value>> {
  return value === undefined ? {} : ({ [key]: value } as Record<Key, Value>);
}

/** Untrusted text fields, each prepared, the absent ones left out. */
function untrustedFields(
  fields: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const entries = Object.entries(fields).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
  );
  return Object.fromEntries(entries.map(([key, value]) => [key, toUntrustedText(value)]));
}

/** An id kept only when it holds nothing to redact. */
function identifier(value: string | undefined): string | undefined {
  return value === undefined ? undefined : toUntrustedIdentifier(value);
}

/**
 * A terminal agent's status on a terminal tab (`AgentStatusEntry`,
 * `src/shared/agent-status/contracts/agent-status-types.ts:54-130`).
 */
const TerminalAgentSchema = z.looseObject({
  state: z.string(),
  agentType: z.string().optional(),
  updatedAt: z.number().optional(),
  stateStartedAt: z.number().optional(),
  interrupted: z.boolean().optional(),
  prompt: z.string().optional(),
  lastAssistantMessage: z.string().optional(),
  terminalHandle: z.string().optional(),
});

/**
 * One tab of a worktree's frame (`RuntimeMobileSessionTab`,
 * `src/shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts.ts`): its type, its
 * id, its title and, for a terminal, the terminal's handle and its agent's status.
 */
const TabSchema = z.looseObject({
  type: z.string(),
  id: z.string(),
  title: z.string().optional(),
  terminal: z.string().optional(),
  agentStatus: TerminalAgentSchema.nullish(),
});

/**
 * One worktree's whole tab frame (`RuntimeMobileSessionTabsResult & { removed? }`,
 * `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts:318-343`).
 */
export const TabsFrameSchema = z.looseObject({
  worktree: z.string(),
  removed: z.boolean().optional(),
  tabs: z.array(z.unknown()).optional(),
});

/** The reduced status of a terminal tab's agent. */
function reduceTerminalAgent(agent: z.infer<typeof TerminalAgentSchema>): Record<string, unknown> {
  return {
    state: toKeyword(agent.state),
    ...present("agentType", agent.agentType === undefined ? undefined : toKeyword(agent.agentType)),
    ...present("updatedAt", agent.updatedAt),
    ...present("stateStartedAt", agent.stateStartedAt),
    ...present("interrupted", agent.interrupted),
    untrusted: untrustedFields({
      prompt: agent.prompt,
      lastAssistantMessage: agent.lastAssistantMessage,
    }),
  };
}

/**
 * Reduces one tab, or leaves it out when it does not have the promised shape.
 *
 * @param value - A tab as Orca sent it.
 * @returns The tab's type, id, title and, for a terminal, its handle and its agent.
 */
export function reduceTab(value: unknown): Record<string, unknown> | undefined {
  const parsed = TabSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const tab = parsed.data;
  const terminal = identifier(tab.terminal ?? tab.agentStatus?.terminalHandle);
  return {
    type: toKeyword(tab.type),
    ...present("tabId", identifier(tab.id)),
    ...present("terminal", terminal),
    ...(tab.agentStatus ? { agent: reduceTerminalAgent(tab.agentStatus) } : {}),
    untrusted: untrustedFields({ title: tab.title }),
  };
}

/**
 * One chat's status (`AgentSessionStatusSummary`,
 * `src/shared/agent-session/agent-session-wire.ts:217-307`).
 */
const SessionSummarySchema = z.looseObject({
  sessionId: z.string(),
  workspaceId: z.string().optional(),
  agent: z.string(),
  status: z.string().nullable(),
  updatedAt: z.number().optional(),
  statusStartedAt: z.number().optional(),
  turnOutcome: z.unknown().optional(),
  awaitsAnswer: z.boolean().optional(),
  // The approval a chat waits on (`AgentSessionAwaitedApproval`, line 270); only its presence is
  // kept, as its input is the command the agent wants to run.
  awaitsApproval: z.unknown().optional(),
  latestPrompt: z.string().optional(),
  lastAssistantMessage: z.string().optional(),
  conversationName: z.string().optional(),
});

/**
 * Reduces one chat's status, or leaves it out when it does not have the promised shape.
 *
 * @param value - The summary as Orca sent it.
 * @returns The session's id, workspace, agent, status, times and its untrusted text.
 */
export function reduceSessionSummary(value: unknown): Record<string, unknown> | undefined {
  const parsed = SessionSummarySchema.safeParse(value);
  const sessionId = parsed.success ? identifier(parsed.data.sessionId) : undefined;
  if (!parsed.success || sessionId === undefined) {
    return undefined;
  }
  const summary = parsed.data;
  return {
    sessionId,
    ...present("workspaceId", identifier(summary.workspaceId)),
    agent: toKeyword(summary.agent),
    status: summary.status === null ? null : toKeyword(summary.status),
    ...present("updatedAt", summary.updatedAt),
    ...present("statusStartedAt", summary.statusStartedAt),
    ...present(
      "turnOutcome",
      typeof summary.turnOutcome === "string" ? toKeyword(summary.turnOutcome) : undefined,
    ),
    ...present("awaitsAnswer", summary.awaitsAnswer),
    ...present("awaitsApproval", summary.awaitsApproval === undefined ? undefined : true),
    untrusted: untrustedFields({
      latestPrompt: summary.latestPrompt,
      lastAssistantMessage: summary.lastAssistantMessage,
      conversationName: summary.conversationName,
    }),
  };
}

/**
 * A notification (`MobileNotificationEvent`,
 * `src/main/runtime/push/notifications/runtime-mobile-notification-controller.ts:32-67`). Its
 * `executionHost`, which can name another runtime, is never read.
 */
const NotificationSchema = z.looseObject({
  source: z.string(),
  title: z.string().optional(),
  body: z.string().optional(),
  worktreeId: z.string().optional(),
  paneKey: z.string().optional(),
  notificationId: z.string().optional(),
  agentState: z.string().optional(),
  emittedAt: z.number().optional(),
});

/**
 * Reduces one notification, or leaves it out when it does not have the promised shape.
 *
 * @param value - The event as Orca sent it.
 * @returns Its source, ids, agent state, time, and its title and body as untrusted text.
 */
export function reduceNotification(value: unknown): Record<string, unknown> | undefined {
  const parsed = NotificationSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const notification = parsed.data;
  return {
    source: toKeyword(notification.source),
    ...present("notificationId", identifier(notification.notificationId)),
    ...present("worktreeId", identifier(notification.worktreeId)),
    ...present("paneKey", identifier(notification.paneKey)),
    ...present(
      "agentState",
      notification.agentState === undefined ? undefined : toKeyword(notification.agentState),
    ),
    ...present("emittedAt", notification.emittedAt),
    untrusted: untrustedFields({ title: notification.title, body: notification.body }),
  };
}

/** A dismissal names the notification it takes back. */
const DismissSchema = z.looseObject({ notificationId: z.string() });

/**
 * Reduces one dismissal.
 *
 * @param value - The event as Orca sent it.
 * @returns The id of the notification taken back, or `undefined` when it has none to keep.
 */
export function reduceDismissal(value: unknown): Record<string, unknown> | undefined {
  const parsed = DismissSchema.safeParse(value);
  const notificationId = parsed.success ? identifier(parsed.data.notificationId) : undefined;
  return notificationId === undefined ? undefined : { notificationId };
}

/** The ids of the chats a `removed` event drops. */
const RemovedSchema = z.looseObject({ sessionIds: z.array(z.string()) });

/**
 * Reduces a `removed` event.
 *
 * @param value - The event as Orca sent it.
 * @returns The removed sessions' ids that hold nothing to redact.
 */
export function reduceRemovedSessions(value: unknown): Record<string, unknown> | undefined {
  const parsed = RemovedSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const sessionIds = parsed.data.sessionIds.map(identifier).filter((id) => id !== undefined);
  return { sessionIds };
}

/**
 * Reduces a worktree's tab frame.
 *
 * @param value - The frame as Orca sent it.
 * @returns The worktree's id, whether it was removed, and its tabs.
 */
export function reduceTabsFrame(value: unknown): Record<string, unknown> | undefined {
  const parsed = TabsFrameSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const frame = parsed.data;
  const tabs = (frame.tabs ?? []).map(reduceTab).filter((tab) => tab !== undefined);
  return {
    ...present("worktreeId", identifier(frame.worktree)),
    ...present("removed", frame.removed),
    tabs,
  };
}
