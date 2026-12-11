import type { OperationClass } from "./operation.js";

/**
 * The checked-in classification overlay: one class per operation, written and reviewed by hand.
 * It is authoritative. Nothing classifies an operation by its name at run time, and an operation
 * missing from this table is unclassified, so it needs the `full` tier (default deny).
 *
 * Rules applied, strictest reading first:
 * - `exec`: anything that amounts to running commands: terminal input, creating a terminal with a
 *   command, launching an agent, running setup scripts or hooks.
 * - `message`: messaging an existing agent. A command that consumes or rebinds another agent's
 *   mail is not `read` and not `message`; it is `write`.
 * - `self`: a command that acts on the machine running this server whatever target is named:
 *   every command Orca's `ignoresRemoteSelection` lists, the entry points Orca runs before its
 *   argument parser, and commands whose handler refuses a remote runtime, so that they only ever
 *   act on this machine. `self` outranks `destructive`: a destructive `self` command stays `self`,
 *   because `self` is refused wherever `destructive` is (and over HTTP in every tier as well).
 *
 * Every entry carries a one-line reason, and the comment above it the Orca source it was checked
 * against, at the pinned release (`orca-pin.json`). Paths are relative to the Orca repository.
 */

/** One row of the classification table. */
export interface ClassificationEntry {
  /** The operation's string form, for example `cli:agent list`. */
  readonly operation: string;
  /** Its class. */
  readonly operationClass: OperationClass;
  /** Why it has that class, in one line. */
  readonly reason: string;
}

/** Builds one row. */
function entry(
  operation: string,
  operationClass: OperationClass,
  reason: string,
): ClassificationEntry {
  return { operation, operationClass, reason };
}

/** Builds one `self` row. */
function self(operation: string, reason: string): ClassificationEntry {
  return entry(operation, "self", reason);
}

/** Operations the first-pass curated tools call (see `curated-operations.ts`). */
const CURATED_ENTRIES: readonly ClassificationEntry[] = [
  // src/cli/specs/core.ts:25
  entry("cli:status", "read", "Reports app, runtime and graph readiness; changes nothing."),
  // src/cli/specs/agent-conversations.ts:6
  entry("cli:agent list", "read", "Lists agents with their state and last message."),
  // src/cli/specs/agent-conversations.ts:21
  entry("cli:agent show", "read", "Shows where one agent is."),
  // src/cli/specs/agent-conversations.ts:33 ("reading never starts it")
  entry("cli:agent read", "read", "Reads a conversation; never starts the agent."),
  // src/cli/specs/agent-conversations.ts:50; src/main/runtime/agent-conversations/agent-conversation-send.ts:128
  entry(
    "cli:agent send",
    "message",
    "Sends a message to an existing chat agent; terminal agents are refused.",
  ),
  // src/cli/specs/agent-conversations.ts:67
  entry("cli:agent wait", "read", "Waits on the stored receipt of an earlier send; sends nothing."),
  // src/cli/specs/agent-launch.ts:36
  entry("cli:agent installed", "read", "Lists the agent CLIs installed on the host."),
  // src/cli/specs/agent-launch.ts:48
  entry(
    "cli:agent models",
    "read",
    "Lists the models an agent can use; Orca may open a discovery session, but no caller command runs.",
  ),
  // src/cli/specs/agent-launch.ts:6
  entry(
    "cli:agent launch",
    "exec",
    "Starts an agent CLI in a workspace, where it can run commands.",
  ),
  // src/cli/specs/orchestration-send-spec.ts:7; src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts:227
  entry(
    "cli:orchestration send",
    "message",
    "Stores mail for an existing agent and types only Orca's fixed pointer line, never the caller's text.",
  ),
  // src/cli/specs/orchestration.ts:103; src/main/runtime/rpc/methods/orchestration/messaging/message-methods.ts:19
  entry("cli:orchestration inbox", "read", "Lists mailboxes without marking anything read."),
  // src/cli/specs/core.ts:122
  entry("cli:terminal list", "read", "Lists live terminals."),
  // src/cli/specs/core.ts:132
  entry("cli:terminal show", "read", "Shows one terminal's metadata and preview."),
  // src/cli/specs/core.ts:138
  entry("cli:terminal read", "read", "Reads bounded terminal output."),
  // src/cli/specs/terminal-send.ts:5
  entry("cli:terminal send", "exec", "Writes input to a live terminal, which can run any command."),
  // src/cli/specs/core.ts:165
  entry("cli:terminal wait", "read", "Waits for a terminal to exit or go idle; sends no input."),
  // src/cli/specs/core.ts:48
  entry("cli:worktree list", "read", "Lists worktrees."),
  // src/cli/specs/core.ts:111
  entry("cli:worktree ps", "read", "Summarises worktrees and the agents in them."),
  // src/cli/specs/core.ts:55
  entry("cli:worktree show", "read", "Shows one worktree."),
  // src/cli/specs/worktree-create.ts:5
  entry(
    "cli:worktree create",
    "exec",
    "Creates a checkout and can run its setup scripts and hooks and launch an agent.",
  ),
  // src/cli/specs/repo.ts:6
  entry("cli:repo list", "read", "Lists the repositories registered in Orca."),
  // src/cli/specs/search.ts:7
  entry("cli:search", "read", "Searches indexed session text; --fresh only waits for the index."),
];

/** Other operations with a notable effect, classified so they are not left to default. */
const NOTED_ENTRIES: readonly ClassificationEntry[] = [
  // src/cli/specs/orchestration.ts:55; src/main/runtime/rpc/methods/orchestration/messaging/check-methods.ts:35
  entry(
    "cli:orchestration check",
    "write",
    "A consuming check marks a terminal's mail handled, and Orca does not check that the caller owns it.",
  ),
  // src/cli/specs/orchestration.ts:12; src/main/runtime/rpc/methods/orchestration/runs/runs.ts:32
  entry(
    "cli:orchestration run-create",
    "write",
    "Binds a terminal's pane as a Run coordinator, cancelling its waiters and redirecting its mail.",
  ),
  // src/cli/specs/core.ts:182
  entry("cli:terminal create", "exec", "Creates a terminal and runs --command in it."),
  // src/cli/specs/environment.ts:7; src/cli/hosts/environment.ts:33 (calls settings.update on the selected runtime)
  entry(
    "cli:host name",
    "admin",
    "Sets the runtime's machine name in its settings; it honours --environment, so it is not self.",
  ),
  // src/cli/specs/plugin.ts:207; src/cli/plugins/dev-watch/plugin-dev-watch.ts:166 (resolveHostPluginPath)
  entry(
    "cli:plugin dev watch",
    "exec",
    "Loads a plugin folder on the selected runtime and runs its code; it honours --environment.",
  ),
];

/** Every command Orca's `ignoresRemoteSelection` lists: dispatch ignores `--environment`. */
const REMOTE_SELECTION_IGNORED_ENTRIES: readonly ClassificationEntry[] = [
  // src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:7
  self("cli:account add", "Signs a managed agent account in on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:31
  self("cli:account list", "Lists this machine's managed agent accounts."),
  // src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:58 (destructive)
  self("cli:account rm", "Removes a managed agent account and its data from this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:4; alias of `account rm` in src/cli/specs/account.ts:58
  self("cli:account remove", "Alias of account rm."),
  // src/cli/dispatch/remote-selection-scope.ts:4; src/cli/specs/account.ts:42
  self("cli:account select", "Selects the account this machine's agent launches use."),
  // src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:7
  self("cli:auth login", "Signs this machine's Orca in to an Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:27
  self("cli:auth logout", "Signs this machine's Orca out of its Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:5; src/cli/specs/auth.ts:19
  self("cli:auth status", "Shows this machine's Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:8
  self("cli:artifacts share", "Publishes a file from this machine with its Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:16
  self("cli:artifacts update", "Republishes a file shared from this machine's profile."),
  // src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:23 (destructive)
  self("cli:artifacts unshare", "Deletes the artifact of a file shared from this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:31
  self("cli:artifacts list", "Lists the artifacts of this machine's Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:6; src/cli/specs/artifacts.ts:37 (destructive)
  self("cli:artifacts delete", "Deletes an artifact of this machine's Orca account."),
  // src/cli/dispatch/remote-selection-scope.ts:6; alias of `artifacts delete` in src/cli/specs/artifacts.ts:37
  self("cli:artifacts rm", "Alias of artifacts delete."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:52
  self("cli:environment add", "Writes a new pairing into this machine's environment store."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:87
  self("cli:environment cancel-stop", "Withdraws a pending stop of a server this machine manages."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:71 (destructive)
  self("cli:environment forget", "Unlinks a managed server from this machine's store."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:59
  self("cli:environment list", "Lists this machine's saved pairings."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:40
  self("cli:environment recover", "Finishes or undoes an interrupted change to a managed server."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:74 (destructive)
  self("cli:environment rm", "Removes a saved pairing from this machine's store."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:32 (destructive)
  self("cli:environment rollback", "Rolls a server this machine manages back a version."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/environment.ts:68
  self("cli:environment show", "Shows one of this machine's saved pairings."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:11
  self("cli:environment status", "Shows a server this machine manages."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:56 (destructive)
  self("cli:environment stop", "Stops and unlinks a server this machine manages."),
  // src/cli/dispatch/remote-selection-scope.ts:7; src/cli/specs/managed-server.ts:19
  self("cli:environment update", "Updates a server this machine manages."),
  // src/cli/dispatch/remote-selection-scope.ts:9; src/cli/specs/environment.ts:18
  self("cli:host list", "Lists the machines this machine's Orca can target."),
  // src/cli/dispatch/remote-selection-scope.ts:11; src/cli/specs/environment.ts:36 (destructive)
  self("cli:host rm", "Removes a saved SSH target from this machine's Orca."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:6
  self("cli:serve", "Starts an Orca runtime server on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:70
  self("cli:serve reset-identity", "Gives this machine's Orca server a new pairing identity."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:58
  self("cli:serve restore resume", "Resumes this machine's paused terminal restores."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:82
  self("cli:serve service install", "Installs a background Orca server service on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:110
  self("cli:serve service status", "Shows this machine's Orca server service."),
  // src/cli/dispatch/remote-selection-scope.ts:12; src/cli/specs/serve.ts:120
  self("cli:serve service uninstall", "Removes this machine's Orca server service."),
  // src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:19
  self("cli:agent hooks off", "Turns off agent status hooks on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:26
  self("cli:agent hooks on", "Turns on agent status hooks on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:6
  self("cli:agent hooks prepare-codex", "Prepares a Codex home on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:14; src/cli/specs/agent-hooks.ts:12
  self("cli:agent hooks status", "Shows this machine's agent status hooks."),
  // src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:17 (hidden)
  self("cli:mcp connect", "Runs one of this machine's MCP servers over stdio."),
  // src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:37 (hidden)
  self("cli:mcp env", "Prints a saved MCP server environment from this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:27 (hidden)
  self("cli:mcp exec", "Starts one of this machine's command MCP servers."),
  // src/cli/dispatch/remote-selection-scope.ts:17; src/cli/specs/vm-env.ts:6
  self("cli:vm env doctor", "Checks this machine's per-workspace environment."),
  // src/cli/dispatch/remote-selection-scope.ts:17; src/cli/specs/vm.ts:6
  self("cli:vm recipe doctor", "Validates an environment recipe on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:18; src/cli/specs/introspection.ts:6
  self("cli:agent-context", "Prints the command schema of this machine's CLI."),
  // src/cli/dispatch/remote-selection-scope.ts:19; src/cli/specs/profile-state.ts:6
  self("cli:profile state exports", "Lists this machine's profile backups."),
  // src/cli/dispatch/remote-selection-scope.ts:19; src/cli/specs/profile-state.ts:12 (destructive)
  self("cli:profile state rollback", "Restores or repairs this machine's Orca profile."),
  // src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:14
  self("cli:plugin create", "Scaffolds a plugin folder on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:83
  self("cli:plugin validate", "Checks a plugin folder on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:96
  self("cli:plugin inspect", "Reads a plugin folder on this machine."),
  // src/cli/dispatch/remote-selection-scope.ts:24; src/cli/specs/skills.ts:78
  self("cli:skills install", "Writes skills into this machine's agent folders."),
  // src/cli/dispatch/remote-selection-scope.ts:24; src/cli/specs/skills.ts:110
  self("cli:skills update", "Rewrites skills in this machine's agent folders."),
];

/** Entry points Orca runs before its argument parser, so they never see `--environment`. */
const PRE_PARSER_ENTRIES: readonly ClassificationEntry[] = [
  // src/cli/index.ts:15
  self("cli:mcp stdio-bridge", "Runs an arbitrary command on this machine as an MCP bridge."),
  // src/cli/cli-main.ts:71; src/cli/specs/core.ts:35
  self("cli:claude-teams", "Starts Claude Code Agent Teams in a terminal on this machine."),
  // src/cli/cli-main.ts:66
  self("cli:agent-teams-tmux", "Runs the Agent Teams tmux shim on this machine."),
];

/** Commands whose handlers refuse a remote runtime, so they only ever act on this machine. */
const LOCAL_ONLY_ENTRIES: readonly ClassificationEntry[] = [
  // src/cli/specs/core.ts:14; src/cli/runtime/client.ts:307 (openOrca launches the local app)
  self("cli:open", "Launches the Orca desktop app on this machine."),
  // src/cli/specs/pair.ts:6; src/main/runtime/rpc/methods/pairing/pairing.ts:51 (pairing-admin, never granted to a paired client)
  self("cli:pair", "Creates a pairing offer on this machine's Orca."),
  // src/cli/specs/pair.ts:38; src/cli/server/pair.ts:77 (requirePairingOwner)
  self("cli:pair devices", "Lists the devices paired with this machine's Orca."),
  // src/cli/specs/pair.ts:45 (destructive); src/cli/server/pair.ts:77 (requirePairingOwner)
  self("cli:pair revoke", "Revokes a device paired with this machine's Orca."),
  // src/cli/specs/plugin.ts:39; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)
  self("cli:plugin types", "Writes plugin typings into a folder on this machine."),
  // src/cli/specs/plugin.ts:68; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)
  self("cli:plugin check", "Runs a plugin's code unsandboxed on this machine."),
  // src/cli/specs/plugin.ts:53; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)
  self("cli:plugin test", "Runs a plugin's tests unsandboxed on this machine."),
  // src/cli/specs/plugin.ts:109; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)
  self("cli:plugin release-entry", "Reads a plugin folder's git state on this machine."),
  // src/cli/specs/skills.ts:46; src/cli/skills/skills.ts:8 (reads the CLI's bundled guides only)
  self("cli:skills list", "Lists the skill guides bundled with this machine's CLI."),
  // src/cli/specs/skills.ts:57; src/cli/skills/skill-guide-get.ts:137
  self("cli:skills get", "Prints a skill guide bundled with this machine's CLI."),
  // alias of `skills get` in src/cli/specs/skills.ts:57
  self("cli:skills show", "Alias of skills get."),
  // src/cli/specs/skills.ts:15; src/cli/skills/skill-sharing.ts:40 (rejectForwardedSkillFilesystem)
  self("cli:skills installed", "Lists the skills installed on this machine."),
  // src/cli/specs/skills.ts:26; src/cli/skills/skill-sharing.ts:40 (rejectForwardedSkillFilesystem)
  self("cli:skills share", "Publishes skills installed on this machine behind a link."),
  // src/cli/specs/google.ts:10; src/cli/google/google.ts:33 (prepare rejects remote selection)
  self("cli:google status", "Shows this machine's Google client and accounts."),
  // src/cli/specs/google.ts:48; src/cli/google/google.ts:33
  self("cli:google connect", "Signs a Google account in on this machine."),
  // src/cli/specs/google.ts:66; src/cli/google/google.ts:33
  self("cli:google disconnect", "Removes a Google account from this machine."),
  // src/cli/specs/google.ts:23; src/cli/google/google.ts:33
  self("cli:google client import", "Adds a Google client to this machine."),
  // src/cli/specs/google.ts:36; src/cli/google/google.ts:33
  self("cli:google client export", "Saves this machine's Google client as a file."),
  // src/cli/specs/google.ts:92; src/cli/google/google.ts:33
  self("cli:google bot", "Changes which Google accounts this machine's bots use."),
  // src/cli/specs/google.ts:79; src/cli/google/google-default-account.ts:11
  self("cli:google default", "Shows or sets this machine's default Google account."),
];

/** The whole table. Order carries no meaning; every operation appears once. */
export const CLASSIFICATION_TABLE: readonly ClassificationEntry[] = [
  ...CURATED_ENTRIES,
  ...NOTED_ENTRIES,
  ...REMOTE_SELECTION_IGNORED_ENTRIES,
  ...PRE_PARSER_ENTRIES,
  ...LOCAL_ONLY_ENTRIES,
];
