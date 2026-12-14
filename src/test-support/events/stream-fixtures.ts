/**
 * Events of the live-event streams, as the containerised `orca-ide serve` sent them at the
 * pinned commit, sanitized: ids are fake, paths are placeholders, and long fields Orca sends that
 * the journal never reads (terminal themes, layout) are shortened. The agent-session status
 * events follow Orca's source (`agent-session-wire.ts:217-307`,
 * `structured-agent-session-status-feed.ts`) and the shapes the harness server sent once this
 * server declared the structured-session capability: on opening, a naming-only snapshot, then
 * `removed` for chats gone since, then the full snapshot; then `status` and `removed` updates.
 */

/** A worktree's id: the repository's id and the worktree's path. */
export const WORKTREE_ID = "00000000-0000-4000-8000-000000000001::/path/to/project/feature";

/** Another worktree's id. */
export const OTHER_WORKTREE_ID = "00000000-0000-4000-8000-000000000001::/path/to/project/other";

/** A terminal handle. */
export const TERMINAL_HANDLE = "term_00000000-0000-4000-8000-0000000000a1";

/** A chat's session id. */
export const SESSION_ID = "00000000-0000-4000-8000-0000000000c1";

/** The tab stream's opening event on a runtime with no open worktree. */
export const TABS_OPENING = { type: "snapshots", authoritative: true, snapshots: [] };

/** A worktree's frame after a plain terminal opened in it. */
export const TABS_TERMINAL_OPENED = {
  type: "updated",
  worktree: WORKTREE_ID,
  publicationEpoch: "headless:pty-backed:fake:client-navigation",
  snapshotVersion: 1,
  activeGroupId: `headless-terminals:${WORKTREE_ID}`,
  activeTabId: "00000000-0000-4000-8000-0000000000b1::00000000-0000-4000-8000-0000000000b2",
  activeTabType: "terminal",
  tabGroups: [{ id: `headless-terminals:${WORKTREE_ID}`, tabOrder: ["fake"] }],
  tabs: [
    {
      type: "terminal",
      id: "00000000-0000-4000-8000-0000000000b1::00000000-0000-4000-8000-0000000000b2",
      parentTabId: "00000000-0000-4000-8000-0000000000b1",
      leafId: "00000000-0000-4000-8000-0000000000b2",
      title: "user@host: ~/project",
      ptyId: `${WORKTREE_ID}@@00000001`,
      terminalTheme: { mode: "dark", theme: { background: "#282c34" } },
    },
  ],
  clientHostedPagesUnreconciled: true,
};

/** A worktree's frame with a terminal agent that finished its turn. */
export const TABS_TERMINAL_AGENT = {
  type: "updated",
  worktree: WORKTREE_ID,
  publicationEpoch: "headless:pty-backed:fake:client-navigation",
  snapshotVersion: 4,
  activeTabType: "terminal",
  tabs: [
    {
      type: "terminal",
      id: "00000000-0000-4000-8000-0000000000d1::00000000-0000-4000-8000-0000000000d2",
      title: "✳ Claude Code",
      ptyId: `${WORKTREE_ID}@@00000002`,
      launchAgent: "claude",
      agentStatus: {
        state: "done",
        prompt: "hello terminal",
        agentType: "claude",
        lastAssistantMessage: "Stub reply: hello terminal",
        mainAgent: { state: "done", stateStartedAt: 1797282645421 },
        paneKey: "00000000-0000-4000-8000-0000000000d1:00000000-0000-4000-8000-0000000000d2",
        updatedAt: 1797282645426,
        stateStartedAt: 1797282645422,
        turnEndDisposition: "identified",
        stateHistory: [],
        terminalHandle: TERMINAL_HANDLE,
        worktreeId: WORKTREE_ID,
        tabId: "00000000-0000-4000-8000-0000000000d1",
        providerSession: { transcriptPath: "/path/to/transcript.jsonl" },
      },
    },
  ],
};

/** A worktree's frame once the worktree was removed. */
export const TABS_WORKTREE_REMOVED = {
  type: "updated",
  worktree: WORKTREE_ID,
  publicationEpoch: "headless:pty-backed:fake:client-navigation",
  snapshotVersion: 9,
  removed: true,
  activeGroupId: null,
  activeTabId: null,
  activeTabType: null,
  tabs: [],
};

/** The notification stream's opening event. */
export const NOTIFICATIONS_READY = {
  type: "ready",
  subscriptionId: "notifications-fake-1",
  epoch: "00000000-0000-4000-8000-0000000000e1",
};

/** The notification id of {@link NOTIFICATION_CHAT_FINISHED}. */
export const CHAT_NOTIFICATION_ID =
  "agent-attention:local%00%00fake:00000000-0000-4000-8000-0000000000c1:turn:fake";

/** A chat finished its turn. */
export const NOTIFICATION_CHAT_FINISHED = {
  type: "notification",
  emittedAt: 1797282569847,
  source: "agent-task-complete",
  title: "project / feature - Claude finished",
  body: "Stub reply: hello from the probe",
  worktreeId: WORKTREE_ID,
  paneKey: `structured-agent-session-${SESSION_ID}:00000000-0000-4000-8000-0000000000c2`,
  notificationId: CHAT_NOTIFICATION_ID,
  attentionKey: CHAT_NOTIFICATION_ID,
  structuredOrigin: {
    scope: { executionHostId: "local", workspaceId: WORKTREE_ID, workspaceKind: "git-worktree" },
    sessionId: SESSION_ID,
  },
  executionHost: { kind: "runtime", id: "fake-runtime" },
};

/** A terminal agent finished its turn. */
export const NOTIFICATION_TERMINAL_DONE = {
  type: "notification",
  source: "agent-task-complete",
  title: "project / feature - Claude finished",
  body: "Stub reply: hello terminal",
  worktreeId: WORKTREE_ID,
  paneKey: "00000000-0000-4000-8000-0000000000d1:00000000-0000-4000-8000-0000000000d2",
  notificationId: "agent:fake:00000000-0000-4000-8000-0000000000d1:1797282581402",
  agentState: "done",
  emittedAt: 1797282582919,
  legacySocketAllowed: true,
  notificationSeq: 5,
};

/** A notification taken back. */
export const DISMISS_CHAT_NOTIFICATION = {
  type: "dismiss",
  notificationId: CHAT_NOTIFICATION_ID,
  dismissedDelivery: { notificationId: CHAT_NOTIFICATION_ID, notificationSeq: 4 },
  notificationSeq: 6,
};

/** One chat's status summary. */
export const SESSION_SUMMARY = {
  sessionId: SESSION_ID,
  workspaceId: WORKTREE_ID,
  agent: "claude",
  status: "working",
  updatedAt: 1797282600000,
  statusStartedAt: 1797282599000,
  awaitsAnswer: false,
  latestPrompt: "Summarise the diff",
  lastAssistantMessage: "Reading the files now.",
  conversationName: "Diff summary",
};

/** The naming-only snapshot the status stream sends first, and again when a chat's name changes. */
export const STATUS_NAMING_SNAPSHOT = {
  type: "snapshot",
  sessions: [],
  namingActiveSessionIds: [SESSION_ID],
};

/** The status stream's opening snapshot. */
export const STATUS_OPENING = { type: "snapshot", sessions: [SESSION_SUMMARY] };

/** One chat's status changed. */
export const STATUS_UPDATE = {
  type: "status",
  session: { ...SESSION_SUMMARY, status: "attention", awaitsAnswer: true },
};

/**
 * A chat waiting on a tool approval, in the shape the harness server sent: `awaitsApproval` holds
 * the tool and the input the agent wants to run.
 */
export const STATUS_APPROVAL = {
  type: "status",
  session: {
    ...SESSION_SUMMARY,
    status: "attention",
    awaitsApproval: { tool: "Bash", input: "touch stub-agent-file" },
    runtimePermission: { fence: 2, mode: "ask" },
    permissionMode: "full-access",
  },
};

/** Chats removed. */
export const STATUS_REMOVED = { type: "removed", sessionIds: [SESSION_ID] };

/** Orca's error data when it refuses the status stream to a client without the capability. */
export const STRUCTURED_SESSION_REFUSAL = {
  refusal: {
    code: "structured_agent_session_unsupported",
    details: { reason: "clientCapabilityMissing" },
  },
};
