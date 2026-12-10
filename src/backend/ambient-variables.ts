/**
 * Environment variables the Orca CLI reads to choose a runtime, a pairing, a profile, an
 * execution host or the identity of its caller, including the few without the `ORCA_` prefix.
 * Only the backend chooses the target, so the CLI backend never passes any of these on to the
 * CLI it starts, whatever the server's own environment holds.
 *
 * `ORCA_USER_DATA_PATH` is deliberately absent: it chooses which saved pairings the CLI sees,
 * and the backend sets it itself, from configuration.
 *
 * Orca reference (pinned commit): `REMOTE_RUNTIME_SELECTOR_ENV_KEYS`, `SHARED_TOOL_PROCESS_CLI_ENV`
 * and `CALLER_IDENTITY_ENV` in `src/shared/agent-session/lifecycle/launch/agent-session-caller-env.ts`,
 * `readRuntimeSourceStamp` in `src/shared/remote-runtime/host-catalog/runtime-source-env.ts`,
 * `readOrchestrationCompatibilityEvidence` in
 * `src/shared/orchestration/orchestration-compatibility-evidence.ts`, the scrub-safe aliases in
 * `src/shared/agent-hook-listener/transport/agent-hook-scrub-safe-env.ts`,
 * `SHARED_TOOL_PROCESS_SESSION_FILES` (read by `src/cli/runtime/session-tool-caller.ts`),
 * `resolveInvocationCwd` in `src/cli/index.ts`, and the direct `process.env` reads under `src/cli/`.
 */
export const AMBIENT_SELECTION_VARIABLES = [
  // Which runtime, pairing or profile the CLI talks to.
  "ORCA_ENVIRONMENT",
  "ORCA_PAIRING_CODE",
  "ORCA_REMOTE_PAIRING",
  "ORCA_DEV_USER_DATA_PATH",
  "ORCA_E2E_USER_DATA_DIR",
  "ORCA_E2E_HOME_DIR",
  "ORCA_RUNTIME_SOURCE_ID",
  "ORCA_RUNTIME_SOURCE_INCARNATION",
  "ORCA_RUNTIME_SOURCE_PROFILE_PATH",
  "ORCA_STRUCTURED_SESSION",
  "ORCA_CLI_COMMAND",
  // Which host or directory the caller is in.
  "ORCA_ORCHESTRATION_COMPATIBILITY_HOST_KIND",
  "ORCA_ORCHESTRATION_COMPATIBILITY_HOST_ID",
  "ORCA_ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION",
  "ORCA_ORCHESTRATION_COMPATIBILITY_ATTACHMENT",
  "ORCA_CLI_CWD",
  "ORCA_CLI_WSL_DISTRO",
  // Who the caller is: a terminal, pane, tab, workspace, agent session, bot or account.
  "ORCA_TERMINAL_HANDLE",
  "ORCA_PANE_KEY",
  "ORCA_AGENT_PANE",
  "ORCA_TAB_ID",
  "ORCA_WORKTREE_ID",
  "ORCA_WORKSPACE_ID",
  "ORCA_AGENT_SESSION_ID",
  "ORCA_AGENT_SESSION_TOOL_TOKEN",
  "ORCA_AGENT_LAUNCH_TOKEN",
  "ORCA_AGENT_LAUNCH",
  "ORCA_BOT_TOOLS_TOKEN",
  "ORCA_MCP_TOKEN",
  "ORCA_SHARED_TOOL_PROCESS_PROVIDER",
  "ORCA_AGENT_TEAMS_TEAM_ID",
  "ORCA_AGENT_TEAMS_TOKEN",
  "ORCA_CLOUD_AUTH_TOKEN",
  // A shared tool process's session (Hermes, Antigravity), traded for that session's identity,
  // and the tmux pane an agent-teams shim reports.
  "HERMES_SESSION_ID",
  "HERMES_SESSION_CHAT_ID",
  "HERMES_HOME",
  "ANTIGRAVITY_CONVERSATION_ID",
  "ANTIGRAVITY_APP_DATA_DIR",
  "TMUX_PANE",
  // Not read by the CLI at the pinned commit (only a test stub names it); removed in case a
  // later Orca reads it.
  "ORCA_SESSION_TOOL_TOKEN",
] as const;
