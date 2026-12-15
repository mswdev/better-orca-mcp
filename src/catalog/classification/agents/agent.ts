import {
  WORKSPACE_SELECTOR_READS,
  WORKSPACE_SELECTOR_SOURCE,
} from "../../_shared/reason-phrases.js";
import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  self,
} from "../../classification-row.js";

/** Which `agent send` calls are only a message; steering the running turn is `write`. */
const AGENT_SEND_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "id",
      reason:
        "The chat agent's session id; terminal agents are refused (agent-conversations.ts:50,57).",
    },
    { name: "text", reason: "The caller's text (agent-conversations.ts:52)." },
    {
      name: "retry-request",
      reason:
        "Replays the earlier send's receipt and never sends twice (agent-conversations.ts:60).",
    },
  ],
  otherFlags: [
    {
      name: "now",
      reason:
        "Steers the running turn, which interrupts its current step (agent-conversations.ts:58; src/main/acp/turns/acp-structured-turns.ts:196; src/main/claude/structured/launch/claude-structured-message-options.ts:218).",
    },
  ],
  otherwise: "write",
};

/** Which `agent installed` calls only read: the flag picks the workspace whose host is listed. */
const AGENT_INSTALLED_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "worktree",
      reason:
        "Selects the workspace whose host is read, resolved by worktree.show and worktree.list. A workspace hosted on a runtime the target manages is read from that runtime; a target is an Orca runtime and what it fronts, so reading through the target is reading the target (src/cli/workspace-selection/workspace-selector.ts:98; src/main/runtime/rpc/methods/preflight/installed-agents.ts:62-92).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `agent list` calls only read: both flags filter the list. */
const AGENT_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "state",
      reason:
        "Keeps agents in one state, checked against the known states (src/cli/agents/agent-conversations.ts:34).",
    },
    {
      name: "worktree",
      reason:
        "Keeps the agents of one workspace, resolved by worktree.show (src/cli/agents/agent-conversations.ts:41-53).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `agent read` calls only read: the conversation and how many entries. */
const AGENT_READ_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "id",
      reason:
        "The agent whose conversation is read; reading never starts it (src/cli/agents/agent-conversations.ts:73; src/cli/specs/agent-conversations.ts:37).",
    },
    {
      name: "limit",
      reason: "How many newest entries, at most 100 (src/cli/agents/agent-conversations.ts:65-74).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `agent show` calls only read: the agent to show. */
const AGENT_SHOW_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "id",
      reason:
        "The agent to show, by its Orca session id (src/cli/agents/agent-conversations.ts:58-61).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `agent wait` calls only read: the receipt to wait on and for how long. */
const AGENT_WAIT_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "request-id",
      reason:
        "The stored receipt of an earlier send to wait on; agent.wait sends nothing (src/cli/agents/agent-send-wait.ts:52-56).",
    },
    {
      name: "timeout",
      reason: "How long to wait, at most 600 seconds (src/cli/agents/agent-send-wait.ts:44-51).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca agent`, `orca chat` and the Agent Teams entry points, one row per command path and alias. */
export const AGENT_ROWS: readonly ClassificationEntry[] = [
  self("cli:agent hooks off", {
    reason: "Turns off agent status hooks on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:19",
  }),
  self("cli:agent hooks on", {
    reason: "Turns on agent status hooks on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:26",
  }),
  self("cli:agent hooks prepare-codex", {
    reason: "Prepares a Codex home on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:6",
  }),
  self("cli:agent hooks status", {
    reason: "Shows this machine's agent status hooks.",
    source: "src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:12",
  }),
  entry("cli:agent installed", "read", {
    reason: `Lists the agent CLIs installed on the host, or on a workspace's host after worktree.show (preflight.installedAgents). On a runtime without that method it falls back to preflight.detectAgents, never with a project, and settings.getAgentLaunch, of which it keeps only the turned-off and default agents; ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/agent-launch.ts:36; src/cli/agents/installed-agents.ts:16-83; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: AGENT_INSTALLED_RULE,
  }),
  entry("cli:agent launch", "exec", {
    reason: "Starts an agent CLI in a workspace, where it can run commands.",
    source: "src/cli/specs/agent-launch.ts:6",
  }),
  entry("cli:agent list", "read", {
    reason: `Lists agents with their state and last message (agent.list), in one workspace after worktree.show; ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/agent-conversations.ts:6; src/cli/agents/agent-conversations.ts:33-57; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: AGENT_LIST_RULE,
  }),
  entry("cli:agent models", "exec", {
    reason:
      "Not a read: when the saved model listing is missing or stale, the runtime starts the agent's provider CLI under the owner's sign-in to fetch a new one and saves it for the model picker (agentSession.modelCatalog with waitForListing).",
    source:
      "src/cli/agents/agent-models.ts:100-101; src/main/native-chat/agent-model-catalog/agent-model-catalog-service.ts:118-128; src/main/native-chat/agent-model-catalog/agent-model-catalog-probe-runner.ts:99; src/main/native-chat/agent-model-catalog/agent-model-catalog-entry-lifetime.ts:232,255; src/main/native-chat/agent-model-catalog/agent-model-catalog-persistence.ts:70-77",
  }),
  entry("cli:agent read", "read", {
    reason: "Reads a conversation (agent.read); never starts the agent.",
    source:
      'src/cli/specs/agent-conversations.ts:33 ("reading never starts it"); src/cli/agents/agent-conversations.ts:64-76',
    argumentRule: AGENT_READ_RULE,
  }),
  entry("cli:agent send", "message", {
    reason:
      "Sends a message to an existing chat agent; terminal agents are refused. Only the plain flags keep it a message.",
    source:
      "src/cli/specs/agent-conversations.ts:50; src/main/runtime/agent-conversations/agent-conversation-send.ts:128",
    argumentRule: AGENT_SEND_RULE,
  }),
  entry("cli:agent show", "read", {
    reason: "Shows where one agent is (agent.show).",
    source: "src/cli/specs/agent-conversations.ts:21; src/cli/agents/agent-conversations.ts:58-63",
    argumentRule: AGENT_SHOW_RULE,
  }),
  entry("cli:agent wait", "read", {
    reason: "Waits on the stored receipt of an earlier send (agent.wait); sends nothing.",
    source: "src/cli/specs/agent-conversations.ts:67; src/cli/agents/agent-send-wait.ts:43-58",
    argumentRule: AGENT_WAIT_RULE,
  }),
  self("cli:agent-teams-tmux", {
    reason: "Runs the Agent Teams tmux shim on this machine.",
    source: "src/cli/cli-main.ts:66",
  }),
  entry("cli:chat rename", "write", {
    reason: "Renames a chat tab (agentSession.rename).",
    source: "src/cli/specs/chat.ts:6; src/cli/agents/chat.ts",
  }),
  self("cli:claude-teams", {
    reason: "Starts Claude Code Agent Teams in a terminal on this machine.",
    source: "src/cli/cli-main.ts:71; src/cli/specs/core.ts:35",
  }),
];
