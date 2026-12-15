/**
 * How this server treats the parameters of runtime methods (`rpc:` operations), beside what
 * `rpc-parameters/` says each parameter reaches. The policy gate refuses what these rows refuse,
 * the native backend sets what they set and refuses the same again, and `orca_describe` words them
 * for clients. Each rule names the Orca source it rests on, at the pinned commit.
 *
 * Paths use the reach table's spelling: `.` between keys, `[]` after a list, `{}` after a map.
 */

/**
 * The name this server signs orchestration mail with. It equals the CLI backend's
 * `ORCHESTRATION_SENDER_LABEL`, and a test keeps the two equal.
 */
export const RPC_SENDER_LABEL = "better-orca-mcp";

/**
 * Which values of a selector that reaches another machine name another Orca runtime, which this
 * server refuses because only the backend chooses the runtime a call reaches:
 *
 * - `every-value`: every value names a paired server, a paired computer or another Orca server,
 *   or an Orca service address that would receive the target's own credentials.
 * - `runtime-host-id`: a value that, once trimmed, starts with `runtime:` (any case) names another
 *   runtime; `local`, `ssh:<id>` and a bare SSH target id name this target or one of its SSH hosts.
 * - `none`: no value names another runtime; it names something the target itself manages.
 */
export type OtherRuntimeValues = "every-value" | "runtime-host-id" | "none";

/** The values of one other-machine selector that name another Orca runtime. */
export interface SelectorValueRule {
  /** The method. */
  readonly method: string;
  /** The parameter's path. */
  readonly parameter: string;
  /** Which of its values name another runtime. */
  readonly values: OtherRuntimeValues;
  /** Why, in words a client can act on. */
  readonly reason: string;
  /** Where Orca reads the value, at the pinned commit. */
  readonly source: string;
}

/** One group of selectors that share a rule. */
interface SelectorGroup {
  readonly values: OtherRuntimeValues;
  readonly reason: string;
  readonly source: string;
  readonly rows: readonly (readonly [method: string, parameter: string])[];
}

/** Orca's parser of execution host ids: `local`, `ssh:<id>` or `runtime:<id>`, trimmed first. */
const EXECUTION_HOST_PARSER = "src/shared/execution-host/execution-host.ts:127";

const SELECTOR_GROUPS: readonly SelectorGroup[] = [
  {
    values: "every-value",
    reason:
      "names a paired server or computer, and only this server chooses the runtime it reaches",
    source:
      "src/main/runtime/rpc/methods/orchestration/messaging/peer-mail-send.ts:159 (send --on and --on-client)",
    rows: [
      ["orchestration.reply", "on"],
      ["orchestration.requestShow", "on"],
      ["orchestration.send", "on"],
      ["orchestration.send", "onClient"],
      ["orchestration.workerList", "on"],
      ["orchestration.workerStart", "on"],
    ],
  },
  {
    values: "every-value",
    reason: "names a recipe environment, an Orca server in a VM, which the call opens",
    source: "src/main/runtime/rpc/methods/host-management/recipe-vm-wake.ts:12",
    rows: [["runtimeEnvironment.wakeRecipeVm", "environment"]],
  },
  {
    values: "every-value",
    reason:
      "names a paired server whose bot the call asks, adds to a group or hands a workspace from, and only this server chooses the runtime it reaches",
    source:
      "src/main/runtime/rpc/methods/bots-create-offer.ts:67; src/shared/bots/bot-group-record-schema.ts:58; src/main/runtime/rpc/methods/bots-take-over.ts:105",
    rows: [
      ["bots.createOffer", "on"],
      ["bots.groups.create", "remoteBots[].environmentId"],
      ["bots.groups.update", "remoteBots[].environmentId"],
      ["bots.takeOver", "takeOver.workspace.environment"],
    ],
  },
  {
    values: "every-value",
    reason:
      "names a paired server whose agents' access to agents here changes, and which the call then reaches",
    source:
      "src/main/runtime/orchestration/federation/paired-server-asks/paired-server-ask-decisions.ts:70-94",
    rows: [["pairedServerAsks.setServerAccess", "environmentId"]],
  },
  {
    values: "every-value",
    reason:
      "names a paired server whose workspace rows the desktop fetches; any value that reaches anything is one",
    source: "src/main/runtime/mobile-desktop-relay/mobile-relay-host-catalog.ts:267-304",
    rows: [["mobileRelay.hosts.worktrees", "hostId"]],
  },
  {
    values: "every-value",
    reason:
      "names the paired runtime environment a file an editor tab shows lives on, which every client that shows the tab reads it from",
    source:
      "src/shared/rpc-contract/workspace-layout/workspace-layout-editor-file-params.ts:6-16; src/shared/workspace-layout/commands/workspace-layout-owner-transitions.ts:138-143",
    rows: [
      ["layout.apply", "command.alsoIn[].renames[].record.file.runtimeEnvironmentId"],
      ["layout.apply", "command.alsoIn[].renames[].view.file.runtimeEnvironmentId"],
      ["layout.apply", "command.file.runtimeEnvironmentId"],
      ["layout.apply", "command.renames[].record.file.runtimeEnvironmentId"],
      ["layout.apply", "command.renames[].view.file.runtimeEnvironmentId"],
      ["layout.apply", "command.tabs[].view.file.runtimeEnvironmentId"],
      ["layout.apply", "command.view.file.runtimeEnvironmentId"],
    ],
  },
  {
    values: "every-value",
    reason:
      "names the address of Orca's artifact service, which receives the profile's Orca cloud session token; only the address the target is set up with is used",
    source:
      "src/main/artifacts/artifact-cloud-config.ts:13-34; src/main/artifacts/artifact-cloud-request.ts:35-55",
    rows: [
      ["artifacts.delete", "apiUrl"],
      ["artifacts.getPublishedLink", "apiUrl"],
      ["artifacts.list", "apiUrl"],
      ["artifacts.publish", "apiUrl"],
      ["artifacts.share", "apiUrl"],
      ["artifacts.unshare", "apiUrl"],
      ["artifacts.update", "apiUrl"],
    ],
  },
  {
    values: "every-value",
    reason:
      "names a managed Orca server, another runtime, which the call reaches over the SSH target it was deployed on",
    source:
      "src/shared/rpc-contract/host-management/managed-server-params.ts:5-10; src/main/managed-server/lifecycle/orcad-managed-runtime-context.ts:60-92",
    rows: [
      ["managedServer.cancelStop", "selector"],
      ["managedServer.recover", "selector"],
      ["managedServer.rollback", "selector"],
      ["managedServer.status", "selector"],
      ["managedServer.stop", "selector"],
      ["managedServer.update", "selector"],
    ],
  },
  {
    values: "runtime-host-id",
    reason:
      "a `runtime:` value names another Orca runtime; `local` or `ssh:<id>` names this target or one of its SSH hosts",
    source: `${EXECUTION_HOST_PARSER}; src/shared/rpc-contract/workspaces/worktree-query-params.ts:13; src/shared/rpc-contract/projects/project-runtime-params.ts:23`,
    rows: [
      ["agentSession.create", "location.executionHostId"],
      ["agentSession.ensure", "location.executionHostId"],
      ["aiVault.prepareSessionResume", "executionHostId"],
      ["projectHostSetup.clone", "hostId"],
      ["projectHostSetup.create", "hostId"],
      ["projectHostSetup.delete", "hostId"],
      ["projectHostSetup.setupExistingFolder", "hostId"],
      ["projectHostSetup.update", "hostId"],
      ["worktree.archive", "hostId"],
      ["worktree.forceDeleteBranch", "hostId"],
      ["worktree.restore", "hostId"],
      ["worktree.rm", "hostId"],
    ],
  },
  {
    values: "runtime-host-id",
    reason:
      "names the execution host whose workspace each run uses; a `runtime:` value would name another Orca runtime",
    source: `src/main/runtime/integrations/automations/runtime-automation-target.ts:54-61; ${EXECUTION_HOST_PARSER}`,
    rows: [
      ["automation.create", "runContext.hostId"],
      ["automation.update", "updates.runContext.hostId"],
    ],
  },
  {
    values: "runtime-host-id",
    reason:
      "names one of the target's saved SSH connections; a `runtime:` value would name another Orca runtime",
    source: `src/shared/execution-host/execution-host.ts:292; src/main/runtime/push/waiting-panes-tracker.ts:29; ${EXECUTION_HOST_PARSER}`,
    rows: [
      ["agent.launch", "target.create.connectionId"],
      ["agent.launchReplay", "target.create.connectionId"],
      ["folderWorkspace.create", "connectionId"],
      ["folderWorkspace.getPathStatus", "connectionId"],
      ["preflight.detectRemoteAgents", "connectionId"],
      ["preflight.detectRemoteWindowsTerminalCapabilities", "connectionId"],
      ["projectGroup.create", "connectionId"],
      ["projectGroup.moveProject", "connectionId"],
      ["repo.addRemote", "connectionId"],
      ["worktree.teardownMissingTerminals", "connectionId"],
    ],
  },
  {
    values: "none",
    reason: "names a WSL distro on the target's own machine",
    source: "src/main/runtime/rpc/methods/agent-hooks/agent-hooks.ts:8",
    rows: [
      ["agentHooks.prepareCodexForWslPane", "wslDistro"],
      ["agentSession.create", "location.wslDistro"],
      ["agentSession.ensure", "location.wslDistro"],
      ["browser.exec", "wslDistro"],
      ["network.browserTunnel", "executionHost.distro"],
    ],
  },
  {
    values: "none",
    reason:
      "names a WSL distro on the target's own machine, whose agent accounts the call reads or changes",
    source:
      "src/shared/rpc-contract/accounts/accounts-params.ts; src/shared/rpc-contract/accounts/antigravity-accounts-params.ts; src/shared/agent-launch/startup/host-account-launch-env.ts:7",
    rows: [
      ["accounts.addCodexFromHome", "wslDistro"],
      ["accounts.antigravityAddCurrent", "wslDistro"],
      ["accounts.antigravityList", "wslDistro"],
      ["accounts.antigravityReadCurrent", "wslDistro"],
      ["accounts.antigravityRemove", "target.wslDistro"],
      ["accounts.antigravityRename", "target.wslDistro"],
      ["accounts.antigravityReorder", "target.wslDistro"],
      ["accounts.antigravitySelect", "target.wslDistro"],
      ["accounts.beginClaudeSignIn", "wslDistro"],
      ["accounts.cancelClaudeSignIn", "wslDistro"],
      ["accounts.consumeCodexResetCredit", "expectedScope.target.wslDistro"],
      ["accounts.finishClaudeSignIn", "wslDistro"],
      ["accounts.selectCodexForTarget", "target.wslDistro"],
      ["accounts.setHostLaunchEnv", "wslDistro"],
    ],
  },
  {
    values: "none",
    reason:
      "names a WSL distro on the target's own machine, whose agents' skill folders the call reads or changes",
    source:
      "src/main/runtime/rpc/methods/skills/skills-discovery-target.ts:7-18; src/main/skills/discovery/skill-discovery-target.ts:59-118; src/main/skills/install/skill-install-destinations.ts:58-70",
    rows: [
      ["skills.delete", "target.projectRuntime.runtime.distro"],
      ["skills.delete", "target.wslDistro"],
      ["skills.discover", "projectRuntime.runtime.distro"],
      ["skills.discover", "wslDistro"],
      ["skills.install", "destination.executionTarget.distro"],
      ["skills.installBundle", "destination.executionTarget.distro"],
      ["skills.previewDelete", "target.projectRuntime.runtime.distro"],
      ["skills.previewDelete", "target.wslDistro"],
      ["skills.previewInstall", "destination.executionTarget.distro"],
      ["skills.removeInstall", "destination.executionTarget.distro"],
      ["skills.share", "target.projectRuntime.runtime.distro"],
      ["skills.share", "target.wslDistro"],
    ],
  },
  {
    values: "none",
    reason: "names one of the target's saved SSH hosts, or a folder or setting on it",
    source:
      "src/main/runtime/rpc/methods/ssh/ssh.ts:105; src/main/runtime/rpc/methods/projects/repo.ts:114",
    rows: [
      ["layout.apply", "command.alsoIn[].renames[].record.file.externalSshTargetId"],
      ["layout.apply", "command.alsoIn[].renames[].view.file.externalSshTargetId"],
      ["layout.apply", "command.file.externalSshTargetId"],
      ["layout.apply", "command.renames[].record.file.externalSshTargetId"],
      ["layout.apply", "command.renames[].view.file.externalSshTargetId"],
      ["layout.apply", "command.tabs[].view.file.externalSshTargetId"],
      ["layout.apply", "command.view.file.externalSshTargetId"],
      ["network.browserTunnel", "executionHost.targetId"],
      ["repo.addRemote", "remotePath"],
      ["ssh.addTarget", "target.host"],
      ["ssh.addTarget", "target.remoteRuntime"],
      ["ssh.browseDir", "targetId"],
      ["ssh.connect", "targetId"],
      ["ssh.updateTarget", "target.host"],
      ["ssh.updateTarget", "target.remoteRuntime"],
    ],
  },
];

/** The rule for every selector the reach table marks as reaching another machine. */
export const RPC_SELECTOR_VALUE_RULES: readonly SelectorValueRule[] = SELECTOR_GROUPS.flatMap(
  (group) =>
    group.rows.map(([method, parameter]) => ({
      method,
      parameter,
      values: group.values,
      reason: group.reason,
      source: group.source,
    })),
);

/**
 * How Orca spells an execution host that is another runtime, `runtime:<environment id>`, which it
 * trims before parsing (`src/shared/execution-host/execution-host.ts:127`); any case is matched,
 * which is stricter than Orca.
 */
export const RPC_RUNTIME_HOST_ID_PATTERN = /^\s*runtime:/i;

/**
 * Key names that may carry an execution host id: a `runtime:` value under one is refused at any
 * depth of every method, the backstop behind the selector rules for keys the reach table has no
 * row for.
 */
export const RPC_HOST_KEY_PATTERN = /host|connection/i;

/** A parameter the backend sets itself and refuses from a caller. */
export interface BackendSetParameter {
  /** The method. */
  readonly method: string;
  /** The top-level parameter. */
  readonly parameter: string;
  /** The value the backend sets. */
  readonly value: string | boolean;
  /** The parameters that, when the caller gives one as a string, leave this one unset. */
  readonly unlessGiven: readonly string[];
  /** True when the server refuses the parameter from a caller. */
  readonly refusedFromCaller: boolean;
  /** Why, in words a client can act on. */
  readonly reason: string;
}

/** Every parameter the backend sets itself. */
export const RPC_BACKEND_SET_PARAMETERS: readonly BackendSetParameter[] = [
  {
    method: "orchestration.send",
    parameter: "from",
    value: RPC_SENDER_LABEL,
    unlessGiven: [],
    refusedFromCaller: true,
    reason: "the server sends mail as itself, never as a terminal it names",
  },
  {
    method: "worktree.create",
    parameter: "noParent",
    value: true,
    unlessGiven: ["parentWorktree", "parentWorkspace"],
    refusedFromCaller: false,
    reason:
      "with no parent named, the new worktree is not nested under a worktree Orca infers, whatever `noParent` the caller sent",
  },
];

/** Values of one parameter the server refuses, compared with case and punctuation removed. */
export interface RefusedValueRule {
  /** The method. */
  readonly method: string;
  /** The top-level parameter. */
  readonly parameter: string;
  /** The refused values, lower case with only letters and digits. */
  readonly values: readonly string[];
  /**
   * `whole` compares the whole value; `anywhere` refuses a value that holds a refused one anywhere
   * once every character but letters and digits is removed, so no quoting or escaping of a command
   * line can split it.
   */
  readonly match: "whole" | "anywhere";
  /** Why, in words a client can act on. */
  readonly reason: string;
  /** Where Orca reads the value, at the pinned commit. */
  readonly source: string;
}

/** The address of the browser's debugging proxy, as compared. */
const DEBUGGING_ADDRESS = "cdpurl";
/** Parent selectors that mean the caller's own worktree, as compared; this server has none. */
const CALLER_RELATIVE_PARENTS: readonly string[] = ["", "active", "current"];
/** Why caller-relative parents are refused. */
const CALLER_RELATIVE_PARENT_REASON =
  "an empty, `active` or `current` parent means the caller's own worktree, and this server has none";

/** Every refused parameter value. */
export const RPC_REFUSED_VALUES: readonly RefusedValueRule[] = [
  {
    method: "browser.get",
    parameter: "what",
    values: [DEBUGGING_ADDRESS],
    match: "whole",
    reason: "`cdp-url` returns the address that controls the browser",
    source: "src/main/runtime/browser/commands/browser-element-actions.ts:181",
  },
  {
    method: "browser.exec",
    parameter: "command",
    values: [DEBUGGING_ADDRESS],
    match: "anywhere",
    reason: "agent-browser's `get cdp-url` returns the address that controls the browser",
    source:
      "src/main/browser/agent-browser/agent-browser-bridge.ts:259; src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:157",
  },
  {
    method: "worktree.create",
    parameter: "parentWorktree",
    values: CALLER_RELATIVE_PARENTS,
    match: "whole",
    reason: CALLER_RELATIVE_PARENT_REASON,
    source: "src/cli/workspaces/worktree-parent-fields.ts:27",
  },
  ...["agent.launch", "agent.launchReplay"].flatMap((method) =>
    ["target.create.parentWorktree", "target.create.parentWorkspace"].map((parameter) => ({
      method,
      parameter,
      values: CALLER_RELATIVE_PARENTS,
      match: "whole" as const,
      reason: CALLER_RELATIVE_PARENT_REASON,
      source: "src/cli/workspaces/worktree-create-parent-selector.ts:55",
    })),
  ),
  {
    method: "worktree.create",
    parameter: "parentWorkspace",
    values: CALLER_RELATIVE_PARENTS,
    match: "whole",
    reason: CALLER_RELATIVE_PARENT_REASON,
    source: "src/cli/workspaces/worktree-create-parent-selector.ts:55",
  },
  {
    method: "worktree.set",
    parameter: "parentWorktree",
    values: CALLER_RELATIVE_PARENTS,
    match: "whole",
    reason: CALLER_RELATIVE_PARENT_REASON,
    source: "src/cli/workspaces/worktree-parent-fields.ts:184",
  },
];

/** Removes case and punctuation before a value is compared with a refused one. */
const NOT_ALPHANUMERIC = /[^a-z0-9]/g;

/**
 * A value as the refused-value rules compare it: lower case, letters and digits only.
 *
 * @param value - A parameter value.
 * @returns The value compared.
 * @example comparableValue("CDP-URL") // "cdpurl"
 */
export function comparableValue(value: string): string {
  return value.toLowerCase().replace(NOT_ALPHANUMERIC, "");
}

/**
 * Whether a rule refuses one string value: the whole value, or a refused value anywhere in it.
 *
 * @param rule - The refused values and how they match; a runtime method's rule or a CLI flag's.
 * @param value - One string found at the rule's parameter.
 * @returns True when the value is refused.
 */
export function isRefusedValue(
  rule: Pick<RefusedValueRule, "values" | "match">,
  value: string,
): boolean {
  const compared = comparableValue(value);
  return rule.match === "whole"
    ? rule.values.includes(compared)
    : rule.values.some((refused) => compared.includes(refused));
}

/** A parameter this server refuses from a caller, whatever its value. */
export interface RefusedParameter {
  /** The method. */
  readonly method: string;
  /** The parameter's path. */
  readonly parameter: string;
  /** Why, in words a client can act on. */
  readonly reason: string;
}

/**
 * Where `connector.act` answers `{ ok, result }` (`connector-act.ts:302-304`, unwrapped by the CLI at
 * `src/cli/slack/slack.ts:98`) and the CLI reads a download's link and ticket, sends the ticket as a
 * bearer token and leaves both out of what it prints.
 */
const CONNECTOR_DOWNLOAD =
  "src/main/runtime/rpc/methods/connector-act.ts:302-304; src/cli/slack/slack.ts:98,146-149; src/cli/slack/slack-action-files.ts:169,205";
/** Where the CLI writes an attached file's bytes to the address the answer names. */
const CONNECTOR_UPLOAD = "src/cli/slack/slack.ts:98,116-122";
/**
 * Where `terminal.create` answers `{ terminal }` with the agent launch token Orca minted for the
 * launch (`agentLaunchTokenFor`), copied in from the pane's record.
 */
const TERMINAL_CREATE_LAUNCH_TOKEN =
  "src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts:154-156; src/main/runtime/terminal/launch/terminal-create.ts:101,288-289; src/main/runtime/terminal/launch/terminal-launch-result.ts:108-117";
/** Where `terminal.recoverPane` answers `{ terminal }` with the replacement's launch facts, its launch token among them. */
const TERMINAL_RECOVER_LAUNCH_TOKEN =
  "src/main/runtime/rpc/methods/terminal/terminal-query-methods.ts:115; src/main/runtime/terminal/recovery/recover-terminal-pane.ts:93-94; src/shared/agent-session/lifecycle/agent-session-resume.ts:329-339";

/**
 * Where `accounts.hostSignInCancel` answers the flow's state, `{ ...status, ...result }`, after
 * waiting at most ten seconds for the login to end: a login still running keeps its `prompt`.
 */
const HOST_SIGN_IN_CANCEL_PROMPT =
  "src/main/runtime/rpc/methods/accounts/accounts.ts:284; src/main/runtime/caller-owned-sign-in-flows.ts:19,247-260; src/main/runtime/caller-owned-sign-in-contract.ts:67-72; src/shared/agent-accounts/host-account-sign-in-types.ts:15-23,34-46";
/** Where `orcaAccount.signIn.cancel` answers the same flow state, whose prompt can be an approval page and its code. */
const ORCA_ACCOUNT_SIGN_IN_CANCEL_PROMPT =
  "src/main/runtime/rpc/methods/orca-account.ts:68-73; src/main/orca-profiles/orca-server-sign-in.ts:98-100; src/main/runtime/caller-owned-sign-in-flows.ts:19,247-260; src/shared/orca-account-server-sign-in.ts:52-59,73,81-89";
/**
 * Where the same prompt can instead be the authorize request: its `state` is what
 * `orcaAccount.signIn.complete` checks a pasted code against, and its `nonce` binds the token
 * the code redeems. Both are fresh secrets of the run.
 */
const ORCA_ACCOUNT_SIGN_IN_CANCEL_AUTHORIZE =
  "src/shared/orca-account-server-sign-in.ts:33-48,73; src/main/orca-profiles/cloud-auth/profile-cloud-pkce.ts:39-52; src/main/orca-profiles/orca-server-sign-in-run.ts:85,108-111; src/main/runtime/rpc/methods/orca-account.ts:60-73";

/** A place in one method's answer that holds a credential under an ordinary-looking key. */
export interface AnswerSecretPath {
  /** The method. */
  readonly method: string;
  /** The path in its answer: `.` between names, `[]` after a list, `{}` after a map. */
  readonly path: string;
  /** Where Orca builds or reads it, at the pinned commit. */
  readonly source: string;
}

/**
 * Credentials at known places in one method's answer: the gate replaces each with `[redacted]` in
 * that method's answer only.
 *
 * Most sit under keys that are ordinary words elsewhere (`ticket`, `url`), so no global credential
 * key can name them without blanking real data. `connector.act`'s Slack download answers the
 * file's `url` and a `ticket` Orca's CLI sends as `Authorization: Bearer` and never prints; an
 * attach answers `upload.url`, an address the caller writes the file to, which may be signed.
 *
 * Others are named here so their removal does not rest on the credential key-name rule alone:
 * `terminal.create` and `terminal.recoverPane` answer the agent launch token Orca minted for the
 * terminal, a caller identity Orca keeps from paired clients in its own status records
 * (`src/shared/agent-status/contracts/agent-status-types.ts:189`). The two sign-in cancels answer
 * a sign-in's prompt, its address and one-time code, when the sign-in has not ended within Orca's
 * wait; an Orca account's prompt can instead be the authorize request, whose `state` and `nonce`
 * belong to the run that is stopping.
 */
export const RPC_ANSWER_SECRET_PATHS: readonly AnswerSecretPath[] = [
  { method: "connector.act", path: "result.download.ticket", source: CONNECTOR_DOWNLOAD },
  { method: "connector.act", path: "result.download.url", source: CONNECTOR_DOWNLOAD },
  { method: "connector.act", path: "result.upload.url", source: CONNECTOR_UPLOAD },
  { method: "terminal.create", path: "terminal.launchToken", source: TERMINAL_CREATE_LAUNCH_TOKEN },
  {
    method: "terminal.recoverPane",
    path: "terminal.launchToken",
    source: TERMINAL_RECOVER_LAUNCH_TOKEN,
  },
  { method: "accounts.hostSignInCancel", path: "prompt.url", source: HOST_SIGN_IN_CANCEL_PROMPT },
  {
    method: "accounts.hostSignInCancel",
    path: "prompt.userCode",
    source: HOST_SIGN_IN_CANCEL_PROMPT,
  },
  {
    method: "orcaAccount.signIn.cancel",
    path: "prompt.verificationUrl",
    source: ORCA_ACCOUNT_SIGN_IN_CANCEL_PROMPT,
  },
  {
    method: "orcaAccount.signIn.cancel",
    path: "prompt.userCode",
    source: ORCA_ACCOUNT_SIGN_IN_CANCEL_PROMPT,
  },
  {
    method: "orcaAccount.signIn.cancel",
    path: "prompt.state",
    source: ORCA_ACCOUNT_SIGN_IN_CANCEL_AUTHORIZE,
  },
  {
    method: "orcaAccount.signIn.cancel",
    path: "prompt.nonce",
    source: ORCA_ACCOUNT_SIGN_IN_CANCEL_AUTHORIZE,
  },
];

/** Why a connector method's chat parameter is refused. */
const CALLING_BOT_CHAT =
  "it names the bot chat the call acts as, a caller identity this server never takes from a client";

/** Why the parent context fields are refused. */
const PARENT_CONTEXT_REASON =
  "Orca's CLI fills it from the caller's own workspace, directory or another environment";
/** The parent context fields Orca's CLI fills (`resolveCreateParentFields`). */
const PARENT_CONTEXT_FIELDS: readonly string[] = [
  "envParentWorkspace",
  "cwdParentWorktree",
  "cwdParentAmbiguous",
  "crossStoreParent",
  "crossStoreParentInferredFrom",
];

/** The parent context fields one method declares, under a path prefix. */
interface ParentContextFields {
  readonly method: string;
  readonly prefix: string;
  readonly fields: readonly string[];
}

/** Which parent context fields each method declares, at the pin; a test checks them against the catalog. */
const PARENT_CONTEXT: readonly ParentContextFields[] = [
  { method: "agent.launch", prefix: "target.create.", fields: PARENT_CONTEXT_FIELDS },
  { method: "agent.launchReplay", prefix: "target.create.", fields: PARENT_CONTEXT_FIELDS },
  { method: "worktree.create", prefix: "", fields: PARENT_CONTEXT_FIELDS },
  {
    method: "worktree.adoptProvisionedRoot",
    prefix: "",
    fields: ["crossStoreParent", "crossStoreParentInferredFrom"],
  },
  {
    method: "worktree.resolveCallerParent",
    prefix: "",
    fields: ["envParentWorkspace", "cwdParentWorktree", "cwdParentAmbiguous"],
  },
  { method: "worktree.set", prefix: "", fields: ["crossStoreParent"] },
  { method: "orchestration.workerStart", prefix: "", fields: ["crossStoreParent"] },
  {
    method: "orchestration.federationAttachStart",
    prefix: "",
    fields: ["crossStoreParent", "crossStoreParentInferredFrom"],
  },
];

/**
 * Parameters refused from a caller whatever their value, beside the reach table's `caller` rows:
 * the parent fields Orca's CLI fills from its environment
 * (`src/cli/workspaces/worktree-parent-fields.ts:38`), the twins of the variables the CLI backend
 * never passes on, and the switch that lists workers on other runtimes.
 */
export const RPC_REFUSED_PARAMETERS: readonly RefusedParameter[] = [
  ...PARENT_CONTEXT.flatMap(({ method, prefix, fields }) =>
    fields.map((field) => ({
      method,
      parameter: `${prefix}${field}`,
      reason: PARENT_CONTEXT_REASON,
    })),
  ),
  {
    method: "orchestration.workerList",
    parameter: "includeRemote",
    reason:
      "it lists workers on other paired runtimes too, and only this server chooses the runtime",
  },
  // The calling bot chat, which the call acts as: `connector-act.ts:114-120` ("the calling chat
  // names its bot; the cloud acts as it", unchecked against the caller), `connector-react.ts:1,39`,
  // `connector-leave-thread.ts:1,42`, `connectors/connector.ts:52,75,139`. Required by each, so
  // none of these methods runs through this server, whatever its class.
  ...[
    ["connector.act", "sessionId"],
    ["connector.react", "sessionId"],
    ["connector.leaveThread", "sessionId"],
    ["connector.reply", "sessionId"],
    ["connector.reply", "paneKey"],
    ["connector.wakeReplyPlace", "sessionId"],
  ].map(([method = "", parameter = ""]) => ({ method, parameter, reason: CALLING_BOT_CHAT })),
];

/**
 * Key names that claim a caller identity: the backstop for methods the reach table has no row for
 * (the unclassified ones), applied at any depth of every method. `launchToken` (terminal.create,
 * session.tabs.createTerminal) ties a terminal to an agent launch, as the variable
 * `ORCA_AGENT_LAUNCH_TOKEN` does for the CLI, which the CLI backend never passes on.
 */
export const RPC_IDENTITY_NAME_PATTERN =
  /^caller[A-Z]|^(?:sender|terminal)PaneKey$|^botToken$|^launchToken$|compatibilityEvidence$/;

/** Where Orca's runtime-method handlers live at the pinned commit. */
const RPC_METHODS_DIRECTORY = "src/main/runtime/rpc/methods";

/**
 * Parameter names that point at a machine: another runtime, host, environment, server, device,
 * address or URL. The first of three patterns that the reach table's tripwire
 * (`CANDIDATE_NAMES` in `rpc-parameters/parameter-reach.test.ts`) and the check of unclassified
 * methods share, so the two never drift apart.
 */
export const RPC_MACHINE_NAME_PATTERN =
  /^(on|onClient|connectionId|executionHostId|hostId|repoHostId|sourceHostId|targetId|environmentId|serverId|computer|deviceId|includeRemote|allComputers|remoteUrl|remoteName|remotePath|remoteRuntime|host|distro|wslDistro|[a-z]*HostId|[a-z]*Url|[a-z]*Uri|endpoint|[a-z]*BaseUrl)$/i;

/** Parameter names that point at another runtime, an environment, an address or a pairing. */
export const RPC_REMOTE_NAME_PATTERN =
  /^([a-z]*RuntimeId|[a-z]*HostRuntime|[a-z]*HostKey|environment|address|remote|[a-z]*Pairing)$/i;

/** Parameter names that claim a caller: its pane, tab, terminal or sender. */
export const RPC_CALLER_NAME_PATTERN =
  /^(caller[A-Z][a-zA-Z]*|[a-z]*PaneKey|fromTabId|splitFromTabId|from|terminalHandle)$/;

/**
 * The names refused at any depth of a method that has no class (pending review, or missing from
 * the catalog over stdio): such a method has no reach rows, so nothing else shows where a
 * parameter of that name reaches.
 */
export const RPC_UNCLASSIFIED_NAME_PATTERNS: readonly RegExp[] = [
  RPC_MACHINE_NAME_PATTERN,
  RPC_REMOTE_NAME_PATTERN,
  RPC_CALLER_NAME_PATTERN,
];

/**
 * Names the patterns above match on an unclassified method that, read in the handler, reach no
 * other machine and claim no caller: `method name`, then why and the Orca source. None at the pinned
 * commit: `callerLoopbackPort` (bots.tools.signIn.start, mcpServers.signIn.start) points a sign-in
 * redirect at a loopback port the caller picks, which suits only a caller on the browser's own
 * machine, so it stays refused.
 */
export const RPC_UNCLASSIFIED_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {};

/**
 * Names refused, at any depth, on unclassified methods whose handlers read a name the patterns
 * miss as a caller identity or another runtime, by method, with the Orca source. The connector
 * methods' chat parameters are refused whatever the class, in {@link RPC_REFUSED_PARAMETERS}.
 */
export const RPC_UNCLASSIFIED_REFUSED_NAMES: Readonly<
  Record<string, { readonly names: readonly string[]; readonly source: string }>
> = {};

/** Names the identity pattern matches that, reviewed, do not claim an identity. */
export const RPC_IDENTITY_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {
  callerLoopbackPort:
    "a loopback port for a sign-in redirect (bots.tools.signIn.start, mcpServers.signIn.start), not who the caller is",
};

/** Why a method that hands out pairing material is refused. */
const RETURNS_PAIRING_MATERIAL = "returns pairing material; pair with the operator command";

/**
 * Methods that mint or return what lets a new client connect to a runtime (a pairing offer, a
 * pairing code or QR payload, a relay or direct endpoint list for one, a device key or token, or a
 * sealed offer for a phone), each with the handler that does it, at the pinned commit. Refused in
 * every tier: an offer minted with its code redacted would still be a live offer on the runtime that
 * nobody can see, so redaction alone is not enough. The `pairing-admin` ones answer only on the
 * owner's local socket (`runtime-rpc-request-admission.ts:61`), so `local` over stdio is where they
 * would reach; the others answer any paired client too.
 */
export const RPC_PAIRING_MATERIAL_METHODS: Readonly<Record<string, string>> = {
  // pairingAdmin.create: mints an offer whose code and QR payload pair a new device.
  "pairing.createOffer": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:49`,
  // The relay endpoint and whether a device credential is installed, for building an offer.
  "pairing.getEndpoints": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:91`,
  // The direct endpoints in the order a QR offer lists them.
  "pairing.getDirectEndpoints": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:103`,
  // Installs the hash of a relay resume token: a credential a client then connects with.
  "pairing.provisionRelay": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:115`,
  // Registers a device's public key, which then signs in as that device.
  "pairing.registerDeviceKey": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:127`,
  // Replaces a pairing token with a client token for the device it returns.
  "pairing.exchangeTicket": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:149`,
  // Returns each delegated phone's device id and token
  // (src/shared/remote-runtime/pairing/delegated-mobile-device-contract.ts).
  "pairing.delegatedMobileDevice.sync": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:187`,
  // Mints a server offer for a delegated phone.
  "pairing.delegatedMobileDevice.createOffer": `${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:200`,
  // Returns a device id and a sealed offer that pairs a phone for a shared bot.
  "botShare.provisionPhone": `${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:61`,
  // Returns the grant with its sealed offer (src/shared/bots/bot-share-phone.ts).
  "sharedBots.phone.provision": `${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:111`,
};

/**
 * Method names that sound like pairing, devices, offers or relays; each must be in
 * {@link RPC_PAIRING_MATERIAL_METHODS} or {@link RPC_PAIRING_NAME_EXCEPTIONS}.
 */
export const RPC_PAIRING_NAME_PATTERN =
  /pair|relay|offer|provision|device|ticket|phone|invite|webclient|qr/i;

/** Orca permissions that govern pairing: every method with one is listed or excepted too. */
export const RPC_PAIRING_PERMISSIONS: readonly string[] = ["pairing-admin", "device-self"];

/** Where the paired-server ask methods live. */
const PAIRED_SERVER_ASKS = `${RPC_METHODS_DIRECTORY}/paired-server-asks/paired-server-asks-methods.ts`;
/** Where the bot offer methods live. */
const BOT_OFFERS = `${RPC_METHODS_DIRECTORY}/bots-remote-offers.ts`;
/** Why a bot offer method hands out no pairing material. */
const BOT_OFFER_CARD =
  "a bot's proposal card in a chat, not a pairing offer; it returns no credential";

/**
 * Methods the pairing name pattern or permissions match that, read at the pinned commit, mint and
 * return nothing a new client could connect with: the reason, then the handler.
 */
export const RPC_PAIRING_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {
  "botShare.revokePhone": `revokes a phone's access to a shared bot; ${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:75`,
  "sharedBots.phone.list": `lists phone grants without their offers; ${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:89`,
  "sharedBots.phone.accept": `accepts a grant, which mints nothing until the refused provision; ${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:100`,
  "sharedBots.phone.decline": `declines a grant; ${RPC_METHODS_DIRECTORY}/bots-share-phone.ts:100`,
  "bots.connector.offer": `${BOT_OFFER_CARD}; ${RPC_METHODS_DIRECTORY}/bots-connector-offer.ts:133`,
  "bots.createOffer": `${BOT_OFFER_CARD}; ${RPC_METHODS_DIRECTORY}/bots-create-offer.ts:205`,
  "bots.offer.abandon": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:140`,
  "bots.offer.answer": `${BOT_OFFER_CARD}; ${RPC_METHODS_DIRECTORY}/bots-offer-answer.ts:51`,
  "bots.offer.create": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:93`,
  "bots.offer.lookup": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:130`,
  "bots.offer.reservation": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:66`,
  "bots.offer.reserve": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:45`,
  "bots.offer.settle": `${BOT_OFFER_CARD}; ${BOT_OFFERS}:76`,
  "browser.setDevice": `emulates a phone or tablet in the browser page; ${RPC_METHODS_DIRECTORY}/browser/browser-extras.ts:165`,
  "emulator.listDevices": `lists simulators and emulators; ${RPC_METHODS_DIRECTORY}/emulator/emulator.ts:142`,
  "host.declareAccount": `declares the device's Orca account and returns nothing; ${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:139`,
  "mobileRelay.hosts.list": `lists the servers a phone can reach, with no credential (src/shared/remote-runtime/relay/mobile-relay-hosts-contract.ts); ${RPC_METHODS_DIRECTORY}/pairing/mobile-relay-hosts.ts:45`,
  "mobileRelay.hosts.worktrees": `lists one server's worktrees for a phone, with no credential; ${RPC_METHODS_DIRECTORY}/pairing/mobile-relay-hosts.ts:53`,
  "mobileRelay.hosts.unwatchRows": `ends a watch, refused as a subscription-ending method; ${RPC_METHODS_DIRECTORY}/pairing/mobile-relay-hosts.ts:80`,
  "mobileRelay.projectSections": `lists project sections for a phone; ${RPC_METHODS_DIRECTORY}/mobile-delivery/mobile-project-sections.ts:13`,
  "notifications.registerPush": `registers this device for push notifications and returns no credential; ${RPC_METHODS_DIRECTORY}/notifications/notifications.ts:129`,
  "notifications.testPush": `sends a test push; ${RPC_METHODS_DIRECTORY}/notifications/notifications.ts:143`,
  "notifications.unregisterPush": `unregisters push; ${RPC_METHODS_DIRECTORY}/notifications/notifications.ts:155`,
  "pairedServerAsks.list": `lists already-paired servers' agent asks, with no credential; ${PAIRED_SERVER_ASKS}:99`,
  "pairedServerAsks.decide": `answers an already-paired server's ask; ${PAIRED_SERVER_ASKS}:143`,
  "pairedServerAsks.servers": `lists already-paired servers, with no credential; ${PAIRED_SERVER_ASKS}:155`,
  "pairedServerAsks.setServerAccess": `sets an already-paired server's agent access; ${PAIRED_SERVER_ASKS}:165`,
  "pairing.listDevices": `lists paired devices' ids, names, scopes and times, never a token; ${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:67`,
  "pairing.revokeDevice": `revokes a paired device; ${RPC_METHODS_DIRECTORY}/pairing/pairing.ts:79`,
  "sidebarInputs.pairedServerRows": `the sidebar's rows of paired servers, with no credential; ${RPC_METHODS_DIRECTORY}/sidebar-inputs/sidebar-inputs.ts:34`,
  "worktree.adoptProvisionedRoot": `adopts a worktree folder a setup provisioned; ${RPC_METHODS_DIRECTORY}/workspaces/worktree-provisioned-root-method.ts:6`,
};

/**
 * Why `webhooks.reveal` is refused: it returns a webhook's key and its URL with the key in the
 * path (`reveal` in `src/main/webhooks/webhook-host-service.ts:294`, "The key, for Orca's UI
 * alone"), which lets anyone send calls into the automation, and neither is under a
 * credential-named key.
 */
const RETURNS_WEBHOOK_KEY = "returns a webhook's key, which Orca hands only to its own UI";

/**
 * Why `orchestration.approvalAnswer` is refused: it answers a worker's permission prompt without
 * showing it. This server lets an approval be allowed only through `orca_agent_respond`, which
 * reads the approval first and checks it ({@link RPC_TOOL_ONLY_METHODS}). Orca's own fence would
 * also refuse the method from here, since the request carries no orchestration contract version
 * (`src/main/runtime/rpc/orchestration/compatibility/orchestration-contract-fence.ts:12-41`).
 */
const ANSWERS_APPROVAL_UNSHOWN =
  "this server allows a chat's approval only through orca_agent_respond, which shows the approval and checks it; refusing a worker's prompt stays possible with `cli:orchestration deny`";

/** Why a method that needs the caller's terminal handle is refused. */
const NEEDS_CALLER_HANDLE =
  "it needs the caller's own terminal handle (`from`), and this server has no terminal";
/** Why a method that needs another caller identity is refused. */
const NEEDS_CALLER_IDENTITY =
  "it needs a caller identity (the bot chat, session, workspace, account or installation it acts as), which this server never takes from a client";
/** Why a method whose parameters cannot be listed is refused. */
const UNLISTED_PARAMETERS =
  "its parameters cannot be listed from the pinned catalog, so the server cannot check them";

/**
 * Methods this server refuses whatever their parameters: those whose top-level parameters the
 * pinned catalog cannot list, those that cannot work without a caller identity the server would
 * have to invent (each requires a parameter the reach table marks as a caller identity, other than
 * the connector chats {@link RPC_REFUSED_PARAMETERS} refuses by name), those that hand out pairing material ({@link RPC_PAIRING_MATERIAL_METHODS}),
 * `webhooks.reveal`, and `orchestration.approvalAnswer`, which answers a worker's approval unshown. Tests compute the first two lists from the data and compare.
 */
export const RPC_REFUSED_METHODS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    [
      "bots.connector.offer",
      "bots.connectors",
      "bots.createOffer",
      "bots.import.done",
      "bots.import.plan",
      "bots.suggest",
      "bots.work.forget",
      "host.declareAccount",
      "host.declareClient",
      "mcpServers.connect",
    ].map((method) => [method, NEEDS_CALLER_IDENTITY]),
  ),
  "orchestration.approvalAnswer": ANSWERS_APPROVAL_UNSHOWN,
  "orchestration.runCreate": NEEDS_CALLER_HANDLE,
  "orchestration.runCurrent": NEEDS_CALLER_HANDLE,
  "orchestration.runUse": NEEDS_CALLER_HANDLE,
  "orchestration.workerStart": NEEDS_CALLER_HANDLE,
  "plugins.panelAction": UNLISTED_PARAMETERS,
  "ui.recordFeatureInteraction": UNLISTED_PARAMETERS,
  "webhooks.reveal": RETURNS_WEBHOOK_KEY,
  ...Object.fromEntries(
    Object.keys(RPC_PAIRING_MATERIAL_METHODS).map((method) => [method, RETURNS_PAIRING_MATERIAL]),
  ),
};

/**
 * Methods that end a subscription or a watch in Orca's runtime, each with the handler line that
 * ends it, at the pinned commit. Refused from every caller in every tier: a client of this server
 * cannot subscribe (streaming methods are refused), so it has no subscription of its own to end,
 * and several of these end a subscription by its id alone, whoever opened it (`cleanup` in
 * `src/main/runtime/client/runtime-subscription-registry.ts:109` checks no owner). This server ends
 * its own subscriptions by closing their sockets, never with one of these: Orca then cleans up
 * everything that socket opened (`cleanupSubscriptionsForConnection` in
 * `src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts:314`).
 */
export const RPC_SUBSCRIPTION_ENDING_METHODS: Readonly<Record<string, string>> = {
  "accounts.antigravityLoginUnsubscribe": `${RPC_METHODS_DIRECTORY}/accounts/antigravity-login-methods.ts:71`,
  "accounts.unsubscribe": `${RPC_METHODS_DIRECTORY}/accounts/accounts.ts:296`,
  "agentSession.unsubscribe": `${RPC_METHODS_DIRECTORY}/structured-sessions/structured-agent-session.ts:269`,
  "browser.screencast.unsubscribe": `${RPC_METHODS_DIRECTORY}/browser/browser-screencast.ts:175`,
  "files.unwatch": `${RPC_METHODS_DIRECTORY}/files/files.ts:270`,
  "layout.unsubscribe": `${RPC_METHODS_DIRECTORY}/workspace-layout/workspace-layout.ts:96`,
  "mobileRelay.hosts.unwatchRows": `${RPC_METHODS_DIRECTORY}/pairing/mobile-relay-hosts.ts:86`,
  "nativeChat.unsubscribe": `${RPC_METHODS_DIRECTORY}/native-chat/native-chat.ts:291`,
  "notifications.unsubscribe": `${RPC_METHODS_DIRECTORY}/notifications/notifications.ts:91`,
  "orcaAccount.unsubscribe": `${RPC_METHODS_DIRECTORY}/orca-account.ts:117`,
  "orchestration.workerApprovalsUnsubscribe": `${RPC_METHODS_DIRECTORY}/orchestration/crew-methods.ts:105`,
  "runtime.clientEvents.unsubscribe": `${RPC_METHODS_DIRECTORY}/client-events/client-events.ts:254`,
  "session.tabs.unsubscribe": `${RPC_METHODS_DIRECTORY}/session-tabs/session-tabs-unsubscribe.ts:26`,
  "session.tabs.unsubscribeAll": `${RPC_METHODS_DIRECTORY}/session-tabs/session-tabs-unsubscribe.ts:44`,
  "terminal.unsubscribe": `${RPC_METHODS_DIRECTORY}/terminal/terminal-viewport-methods.ts:103`,
};

/** Method names that sound like ending a subscription; each must be listed above or below. */
export const RPC_SUBSCRIPTION_NAME_PATTERN = /unsubscribe|unwatch/i;

/**
 * Methods whose names match {@link RPC_SUBSCRIPTION_NAME_PATTERN} but end no subscription, with
 * why. None at the pinned commit.
 */
export const RPC_SUBSCRIPTION_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {};

/** One CLI backend rule and its twin for runtime methods, or why it has none. */
export interface CliRuleTwin {
  /** The CLI rule, as `backend-handling.ts` names it. */
  readonly cliRule: string;
  /** The rule here that does the same for runtime methods, or `none`. */
  readonly twin: string;
  /** Why the twin does the same, or why none is needed. */
  readonly reason: string;
}

/**
 * Every rule of the CLI backend (`../backend-handling.ts`) with its twin here. The parity test
 * walks the CLI tables and fails on a rule this list lacks.
 */
export const RPC_CLI_RULE_TWINS: readonly CliRuleTwin[] = [
  {
    cliRule: "command agent-teams-tmux",
    twin: "none",
    reason: "a pre-parser entry point of Orca's CLI, not a runtime method",
  },
  {
    cliRule: "command claude-teams",
    twin: "none",
    reason: "a pre-parser entry point of Orca's CLI, not a runtime method",
  },
  {
    cliRule: "command mcp stdio-bridge",
    twin: "none",
    reason: "a pre-parser entry point of Orca's CLI, not a runtime method",
  },
  {
    cliRule: "flag --environment",
    twin: "selectors with every value refused: a recipe environment, a managed server, a paired server",
    reason:
      "the native backend dials the target's own runtime; every parameter naming another environment or Orca server is refused",
  },
  {
    cliRule: "flag --pairing-code",
    twin: "none",
    reason:
      "the native backend reads the pairings the CLI saved and never pairs; no parameter chooses the runtime a call is sent to",
  },
  {
    cliRule: "flag --host",
    twin: "selectors with runtime-host-id values, and the host-key backstop",
    reason: "a `runtime:` execution host id is refused in every parameter that takes one",
  },
  {
    cliRule: "flag --project-host-setup",
    twin: "selectors projectHostSetup.* hostId: runtime-host-id",
    reason: "a project host setup's host is refused when it names another runtime",
  },
  {
    cliRule: "flag --parent-environment",
    twin: "refused parameters crossStoreParent and crossStoreParentInferredFrom",
    reason:
      "a parent in another environment reaches the method as a cross-store parent, refused from callers",
  },
  {
    cliRule: "flag --include-remote",
    twin: "refused parameter orchestration.workerList includeRemote",
    reason: "it lists workers on other paired runtimes too; refused from callers",
  },
  {
    cliRule: "flag --on",
    twin: "selectors `on`: every value",
    reason: "every `on` names a paired server",
  },
  {
    cliRule: "flag --on-client",
    twin: "selector orchestration.send onClient: every value",
    reason: "every `onClient` names a paired computer",
  },
  {
    cliRule: "flag --json",
    twin: "none",
    reason: "a runtime method always answers in JSON",
  },
  {
    cliRule: "flag --help",
    twin: "none",
    reason: "a runtime method has no help output; orca_describe answers instead",
  },
  {
    cliRule: "flag --full",
    twin: "none",
    reason:
      "the CLI's `--full` stops it shortening records; a runtime method answers whole records",
  },
  {
    cliRule: "orchestration send --from",
    twin: "backend sets orchestration.send from",
    reason: "the server signs its mail with RPC_SENDER_LABEL and refuses a caller's `from`",
  },
  {
    cliRule: "worktree ps --since",
    twin: "none",
    reason:
      "the CLI fans `--since` out to other targets itself; worktree.ps takes no such parameter",
  },
  {
    cliRule: "get --what cdp-url",
    twin: "value browser.get what",
    reason: "it returns the browser's debugging address",
  },
  {
    cliRule: "exec --command cdp-url",
    twin: "value browser.exec command, matched anywhere",
    reason:
      "agent-browser's `get cdp-url`, anywhere in the command, returns the browser's debugging address",
  },
  {
    cliRule: "worktree create --parent-worktree",
    twin: "value worktree.create parentWorktree, and refused parent context parameters",
    reason: "empty, `active` and `current` mean the caller's own worktree",
  },
  {
    cliRule: "worktree set --parent-worktree",
    twin: "value worktree.set parentWorktree, and refused parent context parameters",
    reason: "empty, `active` and `current` mean the caller's own worktree",
  },
  {
    cliRule: "worktree create --no-parent",
    twin: "backend sets worktree.create noParent",
    reason: "with no parent named, Orca must not infer one",
  },
  {
    cliRule: "file flags on a paired target",
    twin: "none",
    reason: "the CLI reads those files on this server; a runtime method takes the content itself",
  },
  {
    cliRule: "local path flags on a paired target",
    twin: "none",
    reason: "a path in a runtime method's parameters is a path on the target, never on this server",
  },
  {
    cliRule: "class self refused on a paired target",
    twin: "none",
    reason: "a runtime method acts on the runtime that answers it, never on this server",
  },
  {
    cliRule: "command orchestration approve",
    twin: "RPC_REFUSED_METHODS orchestration.approvalAnswer",
    reason:
      "the method behind it, refused whole for the same reason: an approval is allowed only through orca_agent_respond",
  },
  {
    cliRule: "command pair",
    twin: "RPC_PAIRING_MATERIAL_METHODS pairing.createOffer",
    reason: "the method pair calls, refused whole as pairing material",
  },
  {
    cliRule: "command serve",
    twin: "none",
    reason:
      "serve starts a runtime on this machine, which no runtime method does; the offer it mints is pairing.createOffer's",
  },
];

/** A runtime method that one of this server's tools alone may call. */
export interface ToolOnlyMethod {
  /** The tool, by the name it is registered under, that may call the method. */
  readonly tool: string;
  /** What that tool checks before it calls, which a direct call would skip. */
  readonly reason: string;
  /** The Orca source of what the tool checks, at the pinned commit. */
  readonly source: string;
}

/**
 * Runtime methods that only one tool may call, because the tool checks what the call answers and
 * the gate cannot. The gate refuses a call of one of these from any other tool, in every tier, as
 * `tool_only_method`, so `orca_run_write` and a script's `orca.run` (whose calls carry
 * `orca_execute`) cannot reach it. The tool it reads is the one the server sets for the call (the
 * registered name of the tool being run), never a value a client sends.
 */
export const RPC_TOOL_ONLY_METHODS: Readonly<Record<string, ToolOnlyMethod>> = {
  "agentSession.respondToApproval": {
    tool: "orca_agent_respond",
    reason:
      "it reads the approval again first, allows it only when it showed it whole, and never allows one that only a person may allow",
    source: `${RPC_METHODS_DIRECTORY}/structured-sessions/conversation/structured-agent-session-prompt-response.ts:19; src/shared/agent-session/journal/agent-session-journal-types.ts:211 (personOnly)`,
  },
};
