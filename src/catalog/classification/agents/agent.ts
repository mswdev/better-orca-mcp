import { type ClassificationEntry, entry, self } from "../../classification-row.js";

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
    reason: "Lists the agent CLIs installed on the host.",
    source: "src/cli/specs/agent-launch.ts:36",
  }),
  entry("cli:agent launch", "exec", {
    reason: "Starts an agent CLI in a workspace, where it can run commands.",
    source: "src/cli/specs/agent-launch.ts:6",
  }),
  entry("cli:agent list", "read", {
    reason: "Lists agents with their state and last message.",
    source: "src/cli/specs/agent-conversations.ts:6",
  }),
  entry("cli:agent models", "read", {
    reason:
      "Lists the models an agent can use; Orca may open a discovery session, but no caller command runs.",
    source: "src/cli/specs/agent-launch.ts:48",
  }),
  entry("cli:agent read", "read", {
    reason: "Reads a conversation; never starts the agent.",
    source: 'src/cli/specs/agent-conversations.ts:33 ("reading never starts it")',
  }),
  entry("cli:agent send", "message", {
    reason: "Sends a message to an existing chat agent; terminal agents are refused.",
    source:
      "src/cli/specs/agent-conversations.ts:50; src/main/runtime/agent-conversations/agent-conversation-send.ts:128",
  }),
  entry("cli:agent show", "read", {
    reason: "Shows where one agent is.",
    source: "src/cli/specs/agent-conversations.ts:21",
  }),
  entry("cli:agent wait", "read", {
    reason: "Waits on the stored receipt of an earlier send; sends nothing.",
    source: "src/cli/specs/agent-conversations.ts:67",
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
