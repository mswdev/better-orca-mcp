import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/**
 * Classification of agent conversations, launches and activity marks: `agent`, `agentActivity`,
 * `agentCliUpdate`, `agentHooks` and `agentTeams`.
 */
export const RPC_AGENT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:agent.launch", "exec", {
    reason:
      "Launches an agent with a caller-given prompt, arguments, working directory and environment. `callerTerminalHandle` and `callerAgentSessionId` can name any terminal or session, which choose the parent and the recorded creator.",
    source: rpcSource("agent-launch/agent-launch.ts:258"),
  }),
  entry("rpc:agent.launchReplay", "exec", {
    reason:
      "Replays an agent launch by operation id, launching it when it has not run yet. `callerTerminalHandle` and `callerAgentSessionId` can name any terminal or session, which choose the parent and the recorded creator.",
    source: rpcSource("agent-launch/agent-launch.ts:240"),
  }),
  entry("rpc:agent.list", "read", {
    reason: "Lists agent conversations from the worktree process summary.",
    source: rpcSource("agent-conversations/agent-conversation-methods.ts:32"),
  }),
  entry("rpc:agent.read", "read", {
    reason: "Reads an agent conversation's messages.",
    source: rpcSource(
      "agent-conversations/agent-conversation-methods.ts:59",
      "src/main/runtime/agent-conversations/agent-conversation-read.ts",
    ),
  }),
  entry("rpc:agent.send", "write", {
    reason:
      "Sends text to an agent conversation; with now it steers the running turn, so the strictest call is write.",
    source: rpcSource("agent-conversations/agent-conversation-methods.ts:67"),
  }),
  entry("rpc:agent.show", "read", {
    reason: "Shows where an agent conversation lives.",
    source: rpcSource("agent-conversations/agent-conversation-methods.ts:45"),
  }),
  entry("rpc:agent.wait", "read", {
    reason: "Waits for the outcome of an earlier send; sends nothing.",
    source: rpcSource("agent-conversations/agent-conversation-methods.ts:74"),
  }),
  entry("rpc:agentActivity.clear", "write", {
    reason: "Clears the activity marks of the named panes.",
    source: rpcSource("workspaces/agent-activity-methods.ts:146"),
  }),
  entry("rpc:agentActivity.mark", "write", {
    reason: "Applies a patch to the caller's activity marks on the host.",
    source: rpcSource("workspaces/agent-activity-methods.ts:168"),
  }),
  entry("rpc:agentActivity.marks", "read", {
    reason: "Reads the caller's activity marks since a revision.",
    source: rpcSource("workspaces/agent-activity-methods.ts:175"),
  }),
  entry("rpc:agentActivity.orchestration", "read", {
    reason: "Reads the host's agent orchestration graph since a revision.",
    source: rpcSource("workspaces/agent-activity-methods.ts:184"),
  }),
  entry("rpc:agentActivity.setRead", "write", {
    reason: "Marks the named panes' activity read or unread.",
    source: rpcSource("workspaces/agent-activity-methods.ts:120"),
  }),
  entry("rpc:agentCliUpdate.check", "read", {
    reason: "Checks whether newer versions of the named agent CLIs exist.",
    source: rpcSource("host-management/agent-cli-update.ts:17"),
  }),
  entry("rpc:agentCliUpdate.run", "admin", {
    reason: "Installs an update of an agent CLI on the host.",
    source: rpcSource("host-management/agent-cli-update.ts:25"),
  }),
  entry("rpc:agentCliUpdate.subscribe", "read", {
    reason: "Streams the names of agents whose update finished; subscribing changes nothing.",
    source: rpcSource("host-management/agent-cli-update.ts:34"),
  }),
  entry("rpc:agentHooks.prepareCodexForWslPane", "exec", {
    reason:
      "Installs Orca's agent-status hooks into a caller-named Codex home before a WSL shell starts; local CLI only.",
    source: rpcSource("agent-hooks/agent-hooks.ts:8"),
  }),
  entry("rpc:agentTeams.prepareLaunch", "admin", {
    reason:
      "Returns a launch environment built from the runtime's own environment and, with prepareAuth, its Claude credentials.",
    source: rpcSource(
      "terminal/terminal-lifecycle-methods.ts:300",
      "src/main/runtime/terminal/launch/terminal-split-source-authority.ts:157",
    ),
  }),
  entry("rpc:agentTeams.tmuxCompat", "exec", {
    reason: "Runs a tmux-compatible command for Claude agent teams, opening panes that run argv.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:292"),
  }),
];
