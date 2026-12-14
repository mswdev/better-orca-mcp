import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for agents, chats, terminals, history, bots and orchestration reach, by method, then by parameter. */
export const RPC_AGENT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("agent.launch", "accountEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  pathReach("agent.launch", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.automationProvenanceRequest.dispatchToken", {
    kind: "secret",
    detail: "an automation dispatch token that proves the launch's provenance",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  selectorReach("agent.launch", "target.create.connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  pathReach("agent.launch", "target.create.folderPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  selectorReach("agent.launch", "target.create.pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("agent.launch", "target.create.pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("agent.launch", "target.create.repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupAgentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupCommand", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupLaunchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupLaunchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launch", "target.create.startupLaunchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  pathReach("agent.launch", "target.create.startupLaunchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:258",
  }),
  valueReach("agent.launchReplay", "accountEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  pathReach("agent.launchReplay", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.automationProvenanceRequest.dispatchToken", {
    kind: "secret",
    detail: "an automation dispatch token that proves the launch's provenance",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  selectorReach("agent.launchReplay", "target.create.connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  pathReach("agent.launchReplay", "target.create.folderPath", {
    access: "write",
    scope: "host",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  selectorReach("agent.launchReplay", "target.create.pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("agent.launchReplay", "target.create.pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("agent.launchReplay", "target.create.repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.runHooks", {
    kind: "command",
    detail: "runs the repository's setup or archive hook scripts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupAgentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupCommand", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupLaunchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupLaunchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  valueReach("agent.launchReplay", "target.create.startupLaunchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  pathReach("agent.launchReplay", "target.create.startupLaunchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/agent-launch/agent-launch.ts:240",
  }),
  pathReach("agentHooks.prepareCodexForWslPane", "codexHome", {
    access: "write",
    scope: "host",
    detail: "a Codex home the runtime installs Orca's agent-status hooks into",
    source: "src/main/runtime/rpc/methods/agent-hooks/agent-hooks.ts:16",
  }),
  pathReach("agentHooks.prepareCodexForWslPane", "orcaCodexHome", {
    access: "write",
    scope: "host",
    detail: "Orca's managed Codex home for the pane, prepared before the shell starts",
    source: "src/main/runtime/rpc/methods/agent-hooks/agent-hooks.ts:16",
  }),
  selectorReach("agentHooks.prepareCodexForWslPane", "wslDistro", {
    selector: "other-machine",
    detail: "a WSL distro on the runtime's machine, which the call can start",
    source: "src/main/runtime/rpc/methods/agent-hooks/agent-hooks.ts:8",
  }),
  pathReach("agentSession.create", "accountHome.path", {
    access: "run-in",
    scope: "host",
    detail: "an agent account's home folder the started agent uses",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  pathReach("agentSession.create", "firstMessage.body.blocks[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  selectorReach("agentSession.create", "firstMessage.body.blocks[].url", {
    selector: "third-party",
    detail:
      "an image the message carries, as a data URL or a link; whether the runtime fetches a remote one was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  pathReach("agentSession.create", "firstMessage.body.skills[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  selectorReach("agentSession.create", "location.executionHostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  selectorReach("agentSession.create", "location.wslDistro", {
    selector: "other-machine",
    detail: "a WSL distro on the runtime's machine, which the call can start",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:123",
  }),
  pathReach("agentSession.ensure", "accountHome.path", {
    access: "run-in",
    scope: "host",
    detail: "an agent account's home folder the started agent uses",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:133",
  }),
  selectorReach("agentSession.ensure", "location.executionHostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:133",
  }),
  selectorReach("agentSession.ensure", "location.wslDistro", {
    selector: "other-machine",
    detail: "a WSL distro on the runtime's machine, which the call can start",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:133",
  }),
  valueReach("agentSession.setOption", "key", {
    kind: "switch",
    raisesTo: "admin",
    detail:
      "`permissionMode` sets the chat's approval mode and hands it to the running agent; `full-access` lets the agent act without asking",
    source:
      "src/main/native-chat/agent-session-wire/operations/structured-agent-session-host-mutations.ts:259",
  }),
  valueReach("agentSession.mcp", "operation.callbackUrl", {
    kind: "secret",
    detail: "an MCP server's OAuth callback URL, which carries the authorization code",
    source: "src/shared/agent-session/options/protocol/agent-session-mcp.ts:38",
  }),
  valueReach("agentSession.modelCatalog", "relist", {
    kind: "switch",
    raisesTo: "exec",
    detail: "lists again, which can start the agent's CLI headless and save the new catalog",
    source: "src/main/native-chat/agent-model-catalog/agent-model-catalog-lookup.ts:57",
  }),
  valueReach("agentSession.modelCatalog", "waitForListing", {
    kind: "switch",
    raisesTo: "exec",
    detail:
      "waits for a listing, which can start the agent's CLI headless and save the new catalog",
    source:
      "src/main/runtime/rpc/methods/structured-sessions/catalog/structured-agent-session-options-read.ts:88",
  }),
  pathReach("agentSession.queuedMessageUpdate", "images[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source:
      "src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-queued-methods.ts:31",
  }),
  selectorReach("agentSession.queuedMessageUpdate", "images[].url", {
    selector: "third-party",
    detail:
      "an image the message carries, as a data URL or a link; whether the runtime fetches a remote one was not traced",
    source:
      "src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-queued-methods.ts:31",
  }),
  pathReach("agentSession.queuedMessageUpdate", "skills[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source:
      "src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-queued-methods.ts:31",
  }),
  pathReach("agentSession.readVisual", "file", { access: "read", scope: "chat-visuals" }),
  pathReach("agentSession.readVisualImage", "scratchFolder", {
    access: "read",
    scope: "chat-scratch",
  }),
  valueReach("agentSession.rewind", "restoreFiles", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "also restores the worktree's files to the rewound turn",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:83",
  }),
  pathReach("agentSession.send", "body.blocks[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:140",
  }),
  selectorReach("agentSession.send", "body.blocks[].url", {
    selector: "third-party",
    detail:
      "an image the message carries, as a data URL or a link; whether the runtime fetches a remote one was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:140",
  }),
  pathReach("agentSession.send", "body.skills[].path", {
    access: "read",
    scope: "host",
    detail:
      "a host file handed to the chat's agent as an attachment; whether Orca limits it to its attachment store was not traced",
    source: "src/main/runtime/rpc/methods/structured-sessions/structured-agent-session.ts:140",
  }),
  valueReach("agentSession.toolCaller", "token", {
    kind: "secret",
    detail: "a chat's tool token, which the runtime checks and maps to its caller",
    source:
      "src/main/runtime/rpc/methods/structured-sessions/identity/structured-agent-session-tool-caller.ts:8",
  }),
  pathReach("agentSessionAttachment.read", "path", { access: "read", scope: "attachment-store" }),
  pathReach("agentSessionAttachment.readTextChunk", "path", {
    access: "read",
    scope: "attachment-store",
  }),
  valueReach("agentTeams.prepareLaunch", "env", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:300",
  }),
  valueReach("agentTeams.prepareLaunch", "prepareAuth", {
    kind: "secret",
    detail: "authorization for preparing an agent-teams launch",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:300",
  }),
  valueReach("agentTeams.tmuxCompat", "argv", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:292",
  }),
  pathReach("agentTeams.tmuxCompat", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:292",
  }),
  valueReach("agentTeams.tmuxCompat", "token", {
    kind: "secret",
    detail: "an agent-teams token that identifies the calling pane",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:292",
  }),
  pathReach("aiVault.deleteSession", "filePath", {
    access: "write",
    scope: "host",
    detail: "a transcript or session file the runtime deletes",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:203",
  }),
  selectorReach("aiVault.listSessions", "executionHostId", {
    selector: "record",
    detail: "only relabels the listed sessions with the host they came from",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:144",
  }),
  pathReach("aiVault.listSessions", "scopePaths", {
    access: "probe",
    scope: "host",
    detail: "filters sessions by folder; the runtime only resolves each path",
    source: "src/main/ai-vault/scope/session-scope-real-paths.ts:32",
  }),
  pathReach("aiVault.prepareSessionHandoff", "filePath", {
    access: "read",
    scope: "host",
    detail: "a session file the runtime reads",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:189",
  }),
  pathReach("aiVault.prepareSessionHandoffPrompt", "cwd", {
    access: "probe",
    scope: "host",
    detail: "the folder the handoff prompt names",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:196",
  }),
  pathReach("aiVault.prepareSessionHandoffPrompt", "filePath", {
    access: "read",
    scope: "host",
    detail: "a session file the runtime reads",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:196",
  }),
  pathReach("aiVault.prepareSessionResume", "codexHome", {
    access: "write",
    scope: "host",
    detail: "the Codex home the resumed session uses, where the runtime sets up Orca's hooks",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:169",
  }),
  selectorReach("aiVault.prepareSessionResume", "executionHostId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:153",
  }),
  pathReach("aiVault.prepareSessionResume", "filePath", {
    access: "read",
    scope: "host",
    detail: "a session file the runtime reads",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:153",
  }),
  pathReach("aiVault.resolveSessionTitles", "requests[].transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a transcript the runtime reads for its title",
    source: "src/main/runtime/rpc/methods/history/ai-vault.ts:100",
  }),
  pathReach("aiVault.searchSessions", "filters.scopePaths", {
    access: "probe",
    scope: "host",
    detail: "filters sessions by folder; the runtime only resolves each path",
    source: "src/main/ai-vault/scope/session-scope-real-paths.ts:32",
  }),
  valueReach("aiVault.searchSessions", "freshness", {
    kind: "switch",
    raisesTo: "write",
    detail: "`wait-until-current` first runs a full reindex of the host's agent sessions",
    source: "src/main/ai-vault-search/session-search-service-registry.ts:75",
  }),
  valueReach("bots.roster", "allComputers", {
    kind: "switch",
    raisesTo: "write",
    detail: "asks every paired server for its bots",
    source: "src/main/bots/paired-bot-rosters.ts:39",
  }),
  pathReach("nativeChat.readSession", "transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a transcript the runtime reads",
    source: "src/main/runtime/rpc/methods/native-chat/native-chat.ts:80",
  }),
  pathReach("nativeChat.subscribe", "transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a transcript the runtime reads",
    source: "src/main/runtime/rpc/methods/native-chat/native-chat.ts:119",
  }),
  selectorReach("orchestration.partyLocation", "address", {
    selector: "record",
    detail: "an orchestration party's address, answered from this Orca's records",
    source: "src/main/runtime/rpc/methods/orchestration/caller-show.ts:115",
  }),
  selectorReach("orchestration.partyOpen", "address", {
    selector: "record",
    detail: "an orchestration party's address, answered from this Orca's records",
    source: "src/main/runtime/rpc/methods/orchestration/caller-show.ts:125",
  }),
  selectorReach("orchestration.peerMailDeliver", "sender.computer", {
    selector: "record",
    detail: "labels the computer the delivered mail came from",
    source: "src/main/runtime/rpc/methods/orchestration/federation/peer-mail-methods.ts:83",
  }),
  selectorReach("orchestration.reply", "on", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/messaging/reply-method.ts:45",
  }),
  selectorReach("orchestration.requestShow", "on", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/runs/mutation-request-show.ts:10",
  }),
  pathReach("orchestration.send", "files", {
    access: "read",
    scope: "host",
    detail: "host files copied into a bot item's chat",
    source: "src/main/runtime/rpc/methods/orchestration/messaging/bot-item-mail-files.ts:32",
  }),
  selectorReach("orchestration.send", "on", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/messaging/send-methods.ts:44",
  }),
  selectorReach("orchestration.send", "onClient", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/messaging/send-methods.ts:44",
  }),
  valueReach("orchestration.workerList", "includeRemote", {
    kind: "switch",
    raisesTo: "write",
    detail: "also asks paired servers",
    source: "src/main/runtime/rpc/methods/orchestration/worker/worker-list-method.ts:36",
  }),
  selectorReach("orchestration.workerList", "on", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/worker/worker-list-method.ts:36",
  }),
  valueReach("orchestration.workerList", "terminalState", {
    kind: "switch",
    raisesTo: "write",
    detail: "keeps a paging snapshot in a small shared store, which can push out another caller's",
    source:
      "src/main/runtime/rpc/methods/orchestration/worker/fleet/worker-list-snapshot-store.ts:27",
  }),
  selectorReach("orchestration.workerStart", "on", {
    selector: "other-machine",
    detail: "a paired server or computer the call is sent to",
    source: "src/main/runtime/rpc/methods/orchestration/worker/worker-start-method.ts:42",
  }),
  valueReach("session.tabs.createTerminal", "command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  pathReach("session.tabs.createTerminal", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("session.tabs.createTerminal", "env", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("session.tabs.createTerminal", "launchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("session.tabs.createTerminal", "launchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("session.tabs.createTerminal", "launchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  pathReach("session.tabs.createTerminal", "launchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("session.tabs.createTerminal", "launchToken", {
    kind: "secret",
    detail: "a one-time token that ties the terminal to an agent launch",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  pathReach("session.tabs.createTerminal", "resumeProviderSession.transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/session-tabs/session-tab-create-terminal-method.ts:13",
  }),
  valueReach("terminal.create", "agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  pathReach("terminal.create", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "env", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "launchConfig.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "launchConfig.agentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "launchConfig.agentEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  pathReach("terminal.create", "launchConfig.ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.create", "launchToken", {
    kind: "secret",
    detail: "a one-time token that ties the terminal to an agent launch",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  pathReach("terminal.create", "resumeProviderSession.transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  pathReach("terminal.create", "windowTabCreate.creation.startupCwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:44",
  }),
  valueReach("terminal.createAgentSession", "accountEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:63",
  }),
  valueReach("terminal.createAgentSession", "agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:63",
  }),
  valueReach("terminal.createAgentSession", "extraAgentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:63",
  }),
  pathReach("terminal.createAgentSession", "startupCwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:63",
  }),
  valueReach("terminal.ensureAgentSession", "accountEnv", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:51",
  }),
  valueReach("terminal.ensureAgentSession", "agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:51",
  }),
  pathReach("terminal.ensureAgentSession", "ompResumeFilePath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:51",
  }),
  pathReach("terminal.ensureAgentSession", "providerSession.transcriptPath", {
    access: "read",
    scope: "host",
    detail: "a file the started agent resumes from",
    source: "src/main/runtime/rpc/methods/terminal/agent-session.ts:51",
  }),
  valueReach("terminal.list", "placeUnshownLiveTerminals", {
    kind: "switch",
    raisesTo: "write",
    detail: "places live terminals no view shows into the layout",
    source: "src/main/runtime/rpc/methods/terminal/terminal-query-methods.ts:31",
  }),
  pathReach("terminal.readKittyFile", "path", {
    access: "read",
    scope: "host",
    detail: "a file in the workspace or a temporary folder the terminal names",
    source: "src/main/runtime/rpc/methods/terminal/terminal-query-methods.ts:229",
  }),
  selectorReach("terminal.reveal", "executionHostId", {
    selector: "record",
    detail: "picks which host's terminal record to reveal",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:242",
  }),
  valueReach("terminal.split", "command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:160",
  }),
  pathReach("terminal.split", "cwd", {
    access: "run-in",
    scope: "host",
    detail: "the folder a started process runs in",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:160",
  }),
  valueReach("terminal.split", "env", {
    kind: "secret",
    detail: "environment variables for the started process; they can carry credentials",
    source: "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:160",
  }),
  valueReach("webhooks.rotate", "stopNow", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "fails the old key at once and cancels the calls still queued under it",
    source: "src/shared/rpc-contract/webhooks-params.ts:80",
  }),
  valueReach("webhooks.secret", "secret", {
    kind: "secret",
    detail: "a signing secret the Orca cloud stores and checks every call against",
    source: "src/main/webhooks/webhook-host-service.ts:327",
  }),
  valueReach("orchestration.peerMailPull", "clientAsks.previousPairing", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "a pairing fingerprint the caller says it replaced; the runtime drops that pairing's queued mail for the same installation and tells its askers the pairing was re-made, and any fingerprint can be named",
    source: "src/main/runtime/orchestration/federation/client-asks/client-ask-queue.ts:67",
  }),
];
