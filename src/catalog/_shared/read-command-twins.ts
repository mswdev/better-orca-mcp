/** One CLI command classed `read` whose reason names a runtime method classed stricter. */
export interface ReadCommandTwin {
  /** The CLI operation, such as `cli:mcp list`. */
  readonly command: string;
  /** The runtime method its reason names, such as `mcpServers.list`. */
  readonly method: string;
  /** Why the command stays a read although the method is classed stricter. */
  readonly reason: string;
  /** The Orca source the reason was checked against, at the pinned commit. */
  readonly source: string;
}

/**
 * Every `read` CLI command whose reason names a runtime method classed stricter, reviewed one pair
 * at a time against Orca's source. A command is still a read when the flags that make the method
 * stricter raise its class by its argument rule, when the CLI withholds what makes the answer
 * sensitive, or when the method is classed by Orca's permission rather than its effect. The test
 * beside this file computes the pairs from the tables and fails on one this list lacks.
 */
export const READ_COMMAND_TWINS: readonly ReadCommandTwin[] = [
  {
    command: "cli:agent installed",
    method: "preflight.detectAgents",
    reason:
      "A fallback on a runtime without preflight.installedAgents. The method is stricter for `project`, which resolves a project's launch context and can boot a stopped WSL distro; the CLI never sends it, only the workspace, whose host must already be running.",
    source:
      "src/cli/agents/installed-agents.ts:47-70; src/main/runtime/rpc/methods/preflight/preflight.ts:64-80",
  },
  {
    command: "cli:agent installed",
    method: "settings.getAgentLaunch",
    reason:
      "A fallback on a runtime without preflight.installedAgents. The method's answer holds the agent default environment, which can hold credentials; the CLI keeps only the turned-off and default agents from it and prints each agent's id, name and whether it is the default.",
    source: "src/cli/agents/installed-agents.ts:16-37,63-83",
  },
  {
    command: "cli:bot list",
    method: "bots.roster",
    reason:
      "The CLI always asks with allComputers; reading the bots of the servers the target is paired with is reading through the target, and the roster is kept in memory only. The method is stricter for callerSessionId and callerTerminalHandle, which the CLI fills only from ORCA_AGENT_SESSION_ID and ORCA_TERMINAL_HANDLE, and this server never passes those to the CLI.",
    source:
      "src/cli/bots/bot.ts:150-160; src/cli/automations/automation-caller-chat.ts:4-7; src/main/runtime/rpc/methods/bots.ts:136-141",
  },
  {
    command: "cli:emulator logcat",
    method: "emulator.logcat",
    reason:
      "The method is stricter for `filters`, which reach adb's command line unchecked; the CLI never sends filters, only lines, device, emulator and worktree.",
    source: "src/cli/specs/emulator.ts:129-130; src/cli/emulator/emulator.ts:293-301",
  },
  {
    command: "cli:mcp list",
    method: "mcpServers.list",
    reason:
      "The method's answer holds each server's saved address or command line, which can carry a key; the CLI prints only each server's id, name, transport, workspace switches and plugin key.",
    source: "src/cli/mcp/mcp-list.ts:6-24",
  },
  {
    command: "cli:orchestration request-show",
    method: "orchestration.requestShow",
    reason:
      "The method is stricter for `on`, which reads the receipt on a paired server; the CLI sends it only from --on, which this server refuses as a target-selection flag and the argument rule makes write.",
    source: "src/cli/orchestration/recovery/mutation-request-show-handler.ts:8-15",
  },
  {
    command: "cli:orchestration worker-list",
    method: "orchestration.workerList",
    reason:
      "The method is stricter for `on` and `includeRemote`, which reach paired servers, and for `terminalState`, the only parameter that keeps a paging snapshot; the CLI sends them only from --on, --include-remote and --terminal-state, which the argument rule makes write. Without them, workers on paired servers come from this Orca's own records, and a cursor only holds an existing snapshot while its page is read.",
    source:
      "src/cli/orchestration/workers/worker-terminal-handlers.ts:156-182; src/main/runtime/rpc/methods/orchestration/worker/worker-list-method.ts:84-100,128-136; src/main/runtime/orchestration/federation/remote-owned/remote-owned-reads.ts:172-216",
  },
  {
    command: "cli:plugin catalog list",
    method: "plugins.catalogList",
    reason:
      "The method only lists the saved plugin catalogs; it is classed by Orca's host-admin permission, not its effect. A listed address holds no credential: every writer of the catalog store, and the store's own load, parses the address with a schema that refuses a password, and a user name on HTTPS.",
    source:
      "src/cli/plugins/plugin-install.ts:251-258; src/main/runtime/rpc/methods/plugins/plugin-install-methods.ts:149-156; src/main/plugins/cli/plugin-cli-catalogs.ts:48-53; src/shared/plugins/catalog/plugin-marketplace.ts:48-77; src/shared/plugins/installation/plugin-install-lockfile.ts:65-87; src/main/plugins/catalog/plugin-marketplace-service.ts:106-107; src/main/plugins/catalog/plugin-marketplace-store.ts:24,36,75,106",
  },
  {
    command: "cli:plugin logs",
    method: "plugins.getLogs",
    reason:
      "The method only reads a plugin's recent log lines; it is classed by Orca's host-admin permission, not its effect. What a plugin printed is observed output, as a terminal's is to `cli:terminal read`.",
    source:
      "src/cli/plugins/plugin-runtime.ts:220-233; src/main/runtime/rpc/methods/plugins/plugins.ts:257-267",
  },
  {
    command: "cli:ports",
    method: "workspacePorts.scanHost",
    reason:
      "A refresh of data Orca derives itself: a scan evicts the advertised address of a workspace port no longer listening. The caller picks the workspace, not what is evicted; the command's reason says so.",
    source:
      "src/cli/workspace-ports/ports.ts:120-140,166-176; src/main/ports/local-workspace-port-scanner.ts:83-86; src/main/ports/advertised-url-reconciliation.ts:43-77",
  },
  {
    command: "cli:search",
    method: "aiVault.searchSessions",
    reason:
      "The method is stricter for `freshness: wait-until-current`, which first runs a full reindex, and for any scope but `conversation`, since its default, `all`, also matches the identifier index. The CLI sends freshness only for --fresh and the scope only from --scope, and the argument rule keeps a call a read only with --scope conversation (or --index-status, which calls aiVault.searchStatus instead), without --fresh.",
    source:
      "src/cli/session-search/search-command-arguments.ts:129-157; src/cli/session-search/search.ts:38-42; src/main/ai-vault-search/query/session-search-engine.ts:110",
  },
  {
    command: "cli:skills get",
    method: "settings.get",
    reason:
      "The method returns every client setting, and settings can hold credentials; the CLI reads only artifactSharingEnabled and agentSkillSharingEnabled from the answer to choose the guide's sections, and prints the guide.",
    source: "src/cli/skills/skill-guide-host-gate.ts:20-45; src/cli/skills/skill-guide-get.ts:137",
  },
  {
    command: "cli:skills show",
    method: "settings.get",
    reason:
      "Alias of skills get: the method returns every client setting, and settings can hold credentials; the CLI reads only artifactSharingEnabled and agentSkillSharingEnabled from the answer to choose the guide's sections, and prints the guide.",
    source: "src/cli/skills/skill-guide-host-gate.ts:20-45; src/cli/skills/skill-guide-get.ts:137",
  },
  {
    command: "cli:slack find",
    method: "connector.act",
    reason:
      "The CLI fixes the action to `find`, which only reads. It takes the bot chat only from ORCA_AGENT_SESSION_ID, which this server never passes to the CLI, so here it stops with not_a_bot_session before any call.",
    source: "src/cli/slack/slack.ts:67-73,132-160,164",
  },
  {
    command: "cli:slack read",
    method: "connector.act",
    reason:
      "The CLI fixes the action to `read`, which only reads; --download and --out save a file and the argument rule makes them exec. It takes the bot chat only from ORCA_AGENT_SESSION_ID, which this server never passes to the CLI, so here it stops with not_a_bot_session before any call.",
    source: "src/cli/slack/slack.ts:67-73,132-160,166",
  },
  {
    command: "cli:terminal list",
    method: "terminal.list",
    reason:
      "The method is stricter for `placeUnshownLiveTerminals`, which first places a workspace's unshown terminals in the layout; the CLI never sends it, only the workspace, a limit and whether to include layouts.",
    source: "src/cli/terminals/terminal.ts:74-86",
  },
  {
    command: "cli:webhooks list",
    method: "webhooks.list",
    reason:
      "Each hook in the method's answer holds its URL, half a credential; the CLI leaves the URL out of both its JSON and its text.",
    source: "src/cli/webhooks/webhooks.ts:26-40,118-133",
  },
  {
    command: "cli:worktree ps",
    method: "bots.roster",
    reason:
      "Called only with --since, which the argument rule makes write and the backend refuses. Even then the CLI never asks with allComputers, and fills callerSessionId only from ORCA_AGENT_SESSION_ID, which this server never passes to the CLI.",
    source:
      "src/cli/workspaces/worktree-ps.ts:31-59; src/cli/automations/automation-caller-chat.ts:4-7; src/main/runtime/rpc/methods/bots.ts:126-142",
  },
];

/** One CLI command classed `read` that calls no runtime method at all. */
export interface CommandWithoutMethod {
  /** The CLI operation, such as `cli:skills list`. */
  readonly command: string;
  /** What the command does instead, and why it calls no runtime method. */
  readonly reason: string;
  /** The Orca source the reason was checked against, at the pinned commit. */
  readonly source: string;
}

/**
 * Every `read` CLI command whose handler calls no runtime method, reviewed against Orca's source.
 * Every other `read` row names, in its reason, each runtime method its handler can call; the test
 * beside this file fails on a `read` row that names none and is not listed here.
 */
export const READ_COMMANDS_WITHOUT_METHODS: readonly CommandWithoutMethod[] = [
  {
    command: "cli:skills list",
    reason:
      "Prints the names and descriptions of the skill guides bundled with the CLI itself; it opens no connection to a runtime.",
    source: "src/cli/skills/skills.ts:8-19",
  },
];
