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
 * - `every-value`: every value names a paired server, a paired computer or another Orca server.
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
    ],
  },
  {
    values: "none",
    reason: "names one of the target's saved SSH hosts, or a folder or setting on it",
    source:
      "src/main/runtime/rpc/methods/ssh/ssh.ts:105; src/main/runtime/rpc/methods/projects/repo.ts:114",
    rows: [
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
];

/**
 * Key names that claim a caller identity: the backstop for methods the reach table has no row for
 * (the unclassified ones), applied at any depth of every method. `launchToken` (terminal.create,
 * session.tabs.createTerminal) ties a terminal to an agent launch, as the variable
 * `ORCA_AGENT_LAUNCH_TOKEN` does for the CLI, which the CLI backend never passes on.
 */
export const RPC_IDENTITY_NAME_PATTERN =
  /^caller[A-Z]|^(?:sender|terminal)PaneKey$|^botToken$|^launchToken$|compatibilityEvidence$/;

/** Names the identity pattern matches that, reviewed, do not claim an identity. */
export const RPC_IDENTITY_NAME_EXCEPTIONS: Readonly<Record<string, string>> = {
  callerLoopbackPort:
    "a loopback port for a sign-in redirect (bots.tools.signIn.start, mcpServers.signIn.start), not who the caller is",
};

/** Why a method that needs the caller's terminal handle is refused. */
const NEEDS_CALLER_HANDLE =
  "it needs the caller's own terminal handle (`from`), and this server has no terminal";
/** Why a method whose parameters cannot be listed is refused. */
const UNLISTED_PARAMETERS =
  "its parameters cannot be listed from the pinned catalog, so the server cannot check them";

/**
 * Methods this server refuses whatever their parameters: those whose top-level parameters the
 * pinned catalog cannot list, and those that cannot work without a caller identity the server
 * would have to invent. Tests compute both lists from the data and compare.
 */
export const RPC_REFUSED_METHODS: Readonly<Record<string, string>> = {
  "orchestration.runCreate": NEEDS_CALLER_HANDLE,
  "orchestration.runCurrent": NEEDS_CALLER_HANDLE,
  "orchestration.runUse": NEEDS_CALLER_HANDLE,
  "orchestration.workerStart": NEEDS_CALLER_HANDLE,
  "plugins.panelAction": UNLISTED_PARAMETERS,
  "ui.recordFeatureInteraction": UNLISTED_PARAMETERS,
};

/** Where Orca's runtime-method handlers live at the pinned commit. */
const RPC_METHODS_DIRECTORY = "src/main/runtime/rpc/methods";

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
    twin: "selector runtimeEnvironment.wakeRecipeVm environment: every value",
    reason:
      "the native backend dials the target's own runtime; the one parameter naming an environment is refused",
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
];
