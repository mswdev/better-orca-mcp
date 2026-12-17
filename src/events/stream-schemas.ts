import { z } from "zod";
import { isOrcaSessionId, isTerminalHandle } from "../policy/access/operations/orca-identifiers.js";
import {
  toKeyword,
  toUntrustedIdentifier,
  toUntrustedText,
} from "../policy/access/untrusted-text.js";

/**
 * The fields each stream promises, read from Orca's source at the commit in `orca-pin.json` and
 * checked against events recorded from the harness's `orca-ide serve`. Every schema reads only the
 * fields kept and ignores the rest, so a field Orca adds never reaches a client. Text an agent or a
 * person wrote is redacted, cut and kept under `untrusted`; short machine words are kept as words.
 * An id is kept as it is only when it holds nothing to redact, and left out when it does. Ids whose
 * shape Orca fixes (a terminal handle, a chat's session id) are kept outside `untrusted` only when
 * they have that shape; every other id (a worktree's, a tab's, a pane's, a notification's) can
 * hold a path or text a person chose, so it is kept under `untrusted`, with the same name.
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

/** A terminal handle, kept only when it has Orca's shape (`term_` and an id) and nothing to redact. */
function terminalHandle(value: string | undefined): string | undefined {
  return value !== undefined && isTerminalHandle(value) ? identifier(value) : undefined;
}

/** A chat's session id, kept only when it has Orca's shape and nothing to redact. */
function sessionIdentifier(value: string | undefined): string | undefined {
  return value !== undefined && isOrcaSessionId(value) ? identifier(value) : undefined;
}

/**
 * An id from under an event's `untrusted` key.
 *
 * @param event - A reduced event, or a part of one (a tab, a chat).
 * @param key - The id's name, such as `worktreeId`.
 * @returns The id, or `undefined` when the event has none.
 */
export function untrustedIdOf(
  event: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const untrusted = event.untrusted;
  if (typeof untrusted !== "object" || untrusted === null) {
    return undefined;
  }
  const value = (untrusted as Readonly<Record<string, unknown>>)[key];
  return typeof value === "string" ? value : undefined;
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
 * @returns The tab's type and, for a terminal, its handle and its agent; its id and title under
 *   `untrusted`.
 */
export function reduceTab(value: unknown): Record<string, unknown> | undefined {
  const parsed = TabSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const tab = parsed.data;
  const terminal = terminalHandle(tab.terminal ?? tab.agentStatus?.terminalHandle);
  return {
    type: toKeyword(tab.type),
    ...present("terminal", terminal),
    ...(tab.agentStatus ? { agent: reduceTerminalAgent(tab.agentStatus) } : {}),
    untrusted: {
      ...present("tabId", identifier(tab.id)),
      ...untrustedFields({ title: tab.title }),
    },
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
 * @returns The session's id, agent, status and times; its workspace and its text under `untrusted`.
 *   A session whose id does not have Orca's shape is left out.
 */
export function reduceSessionSummary(value: unknown): Record<string, unknown> | undefined {
  const parsed = SessionSummarySchema.safeParse(value);
  const sessionId = parsed.success ? sessionIdentifier(parsed.data.sessionId) : undefined;
  if (!parsed.success || sessionId === undefined) {
    return undefined;
  }
  const summary = parsed.data;
  return {
    sessionId,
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
    untrusted: sessionUntrusted(summary),
  };
}

/** A chat's workspace id and the text an agent or a person wrote. */
function sessionUntrusted(summary: z.infer<typeof SessionSummarySchema>): Record<string, string> {
  return {
    ...present("workspaceId", identifier(summary.workspaceId)),
    ...untrustedFields({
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
 * @returns Its source, agent state and time; its ids, title and body under `untrusted`.
 */
export function reduceNotification(value: unknown): Record<string, unknown> | undefined {
  const parsed = NotificationSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const notification = parsed.data;
  return {
    source: toKeyword(notification.source),
    ...present(
      "agentState",
      notification.agentState === undefined ? undefined : toKeyword(notification.agentState),
    ),
    ...present("emittedAt", notification.emittedAt),
    untrusted: notificationUntrusted(notification),
  };
}

/** A notification's ids, which can hold a path or an automation's name, and its title and body. */
function notificationUntrusted(
  notification: z.infer<typeof NotificationSchema>,
): Record<string, string> {
  return {
    ...present("notificationId", identifier(notification.notificationId)),
    ...present("worktreeId", identifier(notification.worktreeId)),
    ...present("paneKey", identifier(notification.paneKey)),
    ...untrustedFields({ title: notification.title, body: notification.body }),
  };
}

/** A dismissal names the notification it takes back. */
const DismissSchema = z.looseObject({ notificationId: z.string() });

/**
 * Reduces one dismissal.
 *
 * @param value - The event as Orca sent it.
 * @returns The id of the notification taken back, under `untrusted`, or `undefined` when it has
 *   none to keep.
 */
export function reduceDismissal(value: unknown): Record<string, unknown> | undefined {
  const parsed = DismissSchema.safeParse(value);
  const notificationId = parsed.success ? identifier(parsed.data.notificationId) : undefined;
  return notificationId === undefined ? undefined : { untrusted: { notificationId } };
}

/** The ids of the chats a `removed` event drops. */
const RemovedSchema = z.looseObject({ sessionIds: z.array(z.string()) });

/**
 * Reduces a `removed` event.
 *
 * @param value - The event as Orca sent it.
 * @returns The removed sessions' ids that have Orca's shape and hold nothing to redact.
 */
export function reduceRemovedSessions(value: unknown): Record<string, unknown> | undefined {
  const parsed = RemovedSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const sessionIds = parsed.data.sessionIds.map(sessionIdentifier).filter((id) => id !== undefined);
  return { sessionIds };
}

/**
 * Reduces a worktree's tab frame.
 *
 * @param value - The frame as Orca sent it.
 * @returns Whether the worktree was removed, and its tabs; its id under `untrusted`.
 */
export function reduceTabsFrame(value: unknown): Record<string, unknown> | undefined {
  const parsed = TabsFrameSchema.safeParse(value);
  if (!parsed.success) {
    return undefined;
  }
  const frame = parsed.data;
  const tabs = (frame.tabs ?? []).map(reduceTab).filter((tab) => tab !== undefined);
  return {
    ...present("removed", frame.removed),
    tabs,
    untrusted: present("worktreeId", identifier(frame.worktree)),
  };
}
