import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for SSH, settings, preflight, computer use and the device emulator reach, by method, then by parameter. */
export const RPC_HOST_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("computer.hotkey", "allowSystemShortcut", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "lifts the host's refusal of system shortcuts such as emptying the Trash or logging out",
    source: "src/main/computer/action-contracts/computer-blocked-key-combos.ts:166",
  }),
  valueReach("computer.pressKey", "allowSystemShortcut", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "lifts the host's refusal of system shortcuts such as emptying the Trash or logging out",
    source: "src/main/computer/action-contracts/computer-blocked-key-combos.ts:166",
  }),
  valueReach("emulator.exec", "command", {
    kind: "command",
    detail:
      "an adb shell line run on an Android device, or serve-sim arguments run on the host for an iOS simulator",
    source: "src/main/emulator/android/android-input-commands.ts:135",
  }),
  pathReach("emulator.install", "path", {
    access: "read",
    scope: "host",
    detail: "an app package on the runtime's machine that Orca installs onto the device",
    source: "src/main/runtime/rpc/methods/emulator/emulator.ts:28",
  }),
  selectorReach("preflight.agentModels", "worktreeHostId", {
    selector: "record",
    detail: "must equal the host the worktree's record names",
    source: "src/main/runtime/rpc/methods/preflight/installed-agents.ts:63",
  }),
  selectorReach("preflight.detectAgents", "worktreeHostId", {
    selector: "record",
    detail: "must equal the host the worktree's record names",
    source: "src/main/runtime/rpc/methods/preflight/installed-agents.ts:63",
  }),
  selectorReach("preflight.detectRemoteAgents", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/preflight/preflight.ts:82",
  }),
  selectorReach("preflight.detectRemoteWindowsTerminalCapabilities", "connectionId", {
    selector: "other-machine",
    detail: "a saved SSH connection or execution host the call acts on",
    source: "src/main/runtime/rpc/methods/preflight/preflight.ts:90",
  }),
  selectorReach("preflight.installedAgents", "worktreeHostId", {
    selector: "record",
    detail: "must equal the host the worktree's record names",
    source: "src/main/runtime/rpc/methods/preflight/installed-agents.ts:63",
  }),
  valueReach("preflight.refreshAgents", "userInitiated", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "drops running model listings and marks every model catalog stale, so the next reads start agent CLIs again",
    source: "src/main/native-chat/agent-model-catalog/agent-model-catalog-inputs.ts:109",
  }),
  selectorReach("preflight.refreshAgents", "worktreeHostId", {
    selector: "record",
    detail: "must equal the host the worktree's record names",
    source: "src/main/runtime/rpc/methods/preflight/installed-agents.ts:63",
  }),
  valueReach("settings.mutateAgentLaunch", "userArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:99",
  }),
  valueReach("settings.update", "agentDefaultArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  valueReach("settings.update", "agentDefaultEnv", {
    kind: "secret",
    detail: "default agent environment variables the runtime stores; they often hold API keys",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  selectorReach("settings.update", "giteaApiBaseUrl", {
    selector: "third-party",
    detail:
      "stored; the Gitea API endpoint the runtime later calls with the host's Gitea credentials",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  selectorReach("settings.update", "githubProjects.activeProject.host", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  selectorReach("settings.update", "githubProjects.pinned[].host", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  selectorReach("settings.update", "githubProjects.recent[].host", {
    selector: "record",
    detail: "stored in the project's or the host's settings",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:118",
  }),
  valueReach("speech.openAiKey.set", "apiKey", {
    kind: "secret",
    detail:
      "an OpenAI API key; Orca checks it against OpenAI's transcription endpoint, then stores it as a credential",
    source: "src/main/speech/openai-api-key-verification.ts:18-24",
  }),
  valueReach("settings.updateTerminalQuickCommands", "mutation.command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:171",
  }),
  valueReach("settings.updateTerminalQuickCommands", "mutation.command.command", {
    kind: "command",
    detail: "a command the runtime runs, now or when it starts the terminal or server",
    source: "src/main/runtime/rpc/methods/client-state/client-ui.ts:171",
  }),
  selectorReach("ssh.addTarget", "target.host", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:153",
  }),
  pathReach("ssh.addTarget", "target.identityFile", {
    access: "read",
    scope: "host",
    detail: "a private key file the SSH client reads",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:153",
  }),
  valueReach("ssh.addTarget", "target.proxyCommand", {
    kind: "command",
    detail: "an SSH ProxyCommand the runtime runs when it connects",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:153",
  }),
  selectorReach("ssh.addTarget", "target.remoteRuntime", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:153",
  }),
  pathReach("ssh.browseDir", "dirPath", {
    access: "list",
    scope: "ssh-host",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:196",
  }),
  selectorReach("ssh.browseDir", "targetId", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:196",
  }),
  selectorReach("ssh.connect", "targetId", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:105",
  }),
  selectorReach("ssh.getState", "targetId", {
    selector: "record",
    detail: "a saved SSH target whose connection state is read",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:96",
  }),
  selectorReach("ssh.removeTarget", "targetId", {
    selector: "record",
    detail: "a saved SSH target",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:186",
  }),
  selectorReach("ssh.updateTarget", "target.host", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:169",
  }),
  pathReach("ssh.updateTarget", "target.identityFile", {
    access: "read",
    scope: "host",
    detail: "a private key file the SSH client reads",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:169",
  }),
  valueReach("ssh.updateTarget", "target.proxyCommand", {
    kind: "command",
    detail: "an SSH ProxyCommand the runtime runs when it connects",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:169",
  }),
  selectorReach("ssh.updateTarget", "target.remoteRuntime", {
    selector: "other-machine",
    detail: "an SSH host the runtime connects to",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:169",
  }),
  selectorReach("ssh.updateTarget", "targetId", {
    selector: "record",
    detail: "a saved SSH target",
    source: "src/main/runtime/rpc/methods/ssh/ssh.ts:169",
  }),
  valueReach("orcaAccount.signIn.complete", "code", {
    kind: "secret",
    detail:
      "the one-time code of the caller's own sign-in; the host exchanges it with Orca Cloud together with the verifier only it holds",
    source: "src/main/orca-profiles/orca-server-sign-in-run.ts:105-130",
  }),
  valueReach("orcad.terminalCensus", "releaseFinishedAutomationTerminals", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "closes the unused terminals of finished automation runs, ending their processes",
    source: "src/main/runtime/rpc/methods/orcad/orcad-terminal-census.ts:60-66",
  }),
  valueReach("orcaAccount.signIn.start", "switchAccount", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "replaces the signed-in account; committing the switch revokes the replaced session with Orca Cloud",
    source: "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:116-139",
  }),
  valueReach("pairing.exchangeTicket", "deviceToken", {
    kind: "secret",
    detail:
      "a token the client generated to replace its pairing token; Orca saves only its hash, and only for an unexchanged pairing ticket inside its window",
    source: "src/main/runtime/rpc/server/pairing/pairing-ticket-exchange.ts:44-87",
  }),
  selectorReach("pairing.revokeDevice", "deviceId", {
    selector: "record",
    detail: "a device paired with this runtime, which loses its access",
    source: "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:28",
  }),
  valueReach("ui.set", "trustedOrcaHooks", {
    kind: "switch",
    raisesTo: "admin",
    detail:
      "approves a project's orca.yaml hooks, repo-wide or by content hash, so worktree creates that cannot ask run them unasked",
    source: "src/main/workspace-hooks/effective-hook-config.ts:100-131",
  }),
  valueReach("ui.set", "releaseChannelOverride", {
    kind: "switch",
    raisesTo: "admin",
    detail: "picks the release channel this desktop and its servers update from",
    source: "src/main/updater/releases/remote-server-release-policy.ts:84-94",
  }),
  valueReach("ui.set", "browserKagiSessionLink", {
    kind: "secret",
    detail:
      "a search-service session link whose token signs the holder in; ui.get, ui.set, ui.setWorkspaceNotificationMuted and ui.recordFeatureInteraction return it",
    source: "src/shared/orca-profiles/persisted-ui-state-types.ts:270-271",
  }),
  selectorReach("runtimeEnvironment.wakeRecipeVm", "environment", {
    selector: "other-machine",
    detail:
      "a saved recipe environment: an Orca server in a VM this desktop owns, which the call starts",
    source: "src/main/runtime/rpc/methods/host-management/recipe-vm-wake.ts:17",
  }),
];
