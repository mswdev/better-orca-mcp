/**
 * The reviewed lists of every runtime client Orca's CLI builds and every direct call it makes to
 * this machine's runtime (the local transport), with the reason each one is safe here or the
 * refusal that keeps it from running. The catalog build fails on any difference from what
 * `runtime-client-scan.ts` finds at the pin, so a client or call a later Orca adds, moves or
 * removes is looked at by a person before the server is built against that Orca.
 *
 * A client reaches a runtime other than the chosen target when Orca's CLI dials this machine's
 * own Orca or a saved environment by itself. The backend refuses the commands that would do so
 * where this server does not serve that runtime (`SECOND_RUNTIME_ROWS` in
 * `src/backend/cli/routed/second-runtime.ts`), or never passes what would reach it.
 */
import {
  findLocalTransportCalls,
  findLocalTransportImporters,
  findRuntimeClientConstructions,
  findRuntimeClientImporters,
  type OrcaSourceFile,
  type RuntimeClientConstruction,
} from "./runtime-client-scan.js";

/** One reviewed construction. */
export interface ReviewedRuntimeClient extends RuntimeClientConstruction {
  /** Which runtime the client reaches, and why it is safe here or what refuses it. */
  readonly reason: string;
  /** Commands in `SECOND_RUNTIME_ROWS` that the backend refuses unless it serves that runtime. */
  readonly secondRuntimeCommands?: readonly string[];
  /** Variables the client needs that the backend never passes (`AMBIENT_SELECTION_VARIABLES`). */
  readonly withheldVariables?: readonly string[];
}

/** A file that loads the client class as a value yet builds none of the reviewed clients. */
export interface ReviewedImporter {
  readonly file: string;
  readonly reason: string;
}

const CLI_MAIN = "src/cli/cli-main.ts";
const WORKTREE_PARENT_FIELDS = "src/cli/workspaces/worktree-parent-fields.ts";
/** The arguments of a client to this machine's own Orca, with every ambient selection ignored. */
const THIS_MACHINE = "(undefined, undefined, null, null)";

/** Every runtime client the CLI builds at the pin, by file, enclosing scope and arguments. */
export const REVIEWED_RUNTIME_CLIENTS: readonly ReviewedRuntimeClient[] = [
  {
    file: "src/cli/automations/automation-destination.ts",
    scope: "routeAutomationCreate",
    call: "new RuntimeClient(client.userDataPath, undefined, null, server.id)",
    reason:
      "automations create on the local target writes a managed SSH host's automation to that host's paired Orca server (lines 92-126). Refused unless every saved environment is allowed.",
    secondRuntimeCommands: ["automations create"],
  },
  {
    file: CLI_MAIN,
    scope: "runCliMain",
    call: `new (await loadRuntimeClientClass())${THIS_MACHINE}`,
    reason:
      "Trades a session tool token with this machine's Orca (adoptSessionToolCaller, src/cli/runtime/session-tool-caller.ts:210-222). It runs only with one of two variables set, and the backend passes neither.",
    withheldVariables: ["ORCA_AGENT_SESSION_TOOL_TOKEN", "ORCA_SHARED_TOOL_PROCESS_PROVIDER"],
  },
  {
    file: CLI_MAIN,
    scope: "listSshTargetsForSuggestion",
    call: `new RuntimeClientClass${THIS_MACHINE}`,
    reason:
      "Lists this machine's SSH targets only to suggest one when --environment or --host runtime:<id> names no saved environment (src/cli/hosts/execution-host-flag.ts:101,303). The backend passes --environment only with a saved environment's name, and --host only as local or ssh:<id>. A pairing removed or renamed between this server's listing and Orca's read of its store still reaches the lookup, which at the pinned release reads the SSH targets' ids, labels, platforms and connection state (ssh.listTargetSummaries; from an Orca without it, ssh.listTargets and ssh.getState, and such an older Orca may return more of each record); the error that carries them maps to target_unauthenticated with this server's words, and its data is dropped either way (keepsData: false in src/backend/cli/error-mapping.ts).",
  },
  {
    file: CLI_MAIN,
    scope: "verifySshTargets",
    call: `new RuntimeClientClass${THIS_MACHINE}`,
    reason:
      "Checks that a --host alias names one host (assertAliasNamesOneHost, src/cli/hosts/execution-host-flag.ts:162). The backend never passes an alias: --host is only local or ssh:<id>.",
  },
  {
    file: CLI_MAIN,
    scope: "client",
    call: "new RuntimeClientClass(undefined, undefined, remotePairingCode, remoteEnvironment, resolveOrchestrationCliExecutable(), argv)",
    reason:
      "The client of the chosen target, selected by --environment, which only the backend sets.",
  },
  {
    file: CLI_MAIN,
    scope: "runClaudeTeams",
    call: `new (await loadRuntimeClientClass())${THIS_MACHINE}`,
    reason:
      "The claude-teams entry point, before the parser. The backend refuses it (pre-parser rows of src/backend/cli/routed/command-pinning.ts).",
  },
  {
    file: CLI_MAIN,
    scope: "runAgentTeamsTmuxShim",
    call: "new (await loadRuntimeClientClass())(undefined, 10_000)",
    reason:
      "The agent-teams-tmux entry point, before the parser. The backend refuses it (pre-parser rows of src/backend/cli/routed/command-pinning.ts).",
  },
  {
    file: "src/cli/mcp/mcp-connect.ts",
    scope: "connect",
    call: "new RuntimeClient(client.userDataPath, undefined, null, null)",
    reason:
      "A reconnect builds a fresh client to this machine's Orca only when the first client was not remote (lines 82-86), that is, on the local target: the same runtime.",
  },
  {
    file: "src/cli/orchestration/identity/agent-server-route.ts",
    scope: "isOrcaVerifiedAgent",
    call: "new RuntimeClient(undefined, 10_000, null, null)",
    reason:
      "Asks this machine's Orca whether the caller is one of its agents, only with one of two variables set (lines 28-31), and the backend passes neither.",
    withheldVariables: ["ORCA_AGENT_SESSION_ID", "ORCA_AGENT_LAUNCH_TOKEN"],
  },
  {
    file: "src/cli/terminals/paired-terminal-desktop-reveal.ts",
    scope: "revealPairedTerminalOnLocalDesktop",
    call: "new RuntimeClient(client.userDataPath, undefined, null, null)",
    reason:
      "terminal focus and terminal switch on a paired target ask this machine's Orca to reveal the terminal (terminal.reveal), which can move its window. Refused unless this server serves that Orca as the local target.",
    secondRuntimeCommands: ["terminal switch", "terminal focus"],
  },
  {
    file: "src/cli/workspaces/worktree-parent-environment.ts",
    scope: "parentEnvironmentClient",
    call: "new RuntimeClient(client.userDataPath, undefined, null, environment.route === LOCAL_ENVIRONMENT ? null : environment.route)",
    reason:
      "Reaches a parent's environment for --parent-environment, which the backend refuses as a target-selection flag, or for a caller-relative parent (active, current), which the pinning table refuses.",
  },
  {
    file: WORKTREE_PARENT_FIELDS,
    scope: "callerOrcaClient",
    call: "new RuntimeClient(client.userDataPath, undefined, null, null)",
    reason:
      "worktree show, current and ps on a paired target read this machine's Orca store id (worktree.lineageList) to label a parent in another store. Allowed: it returns only that id, and where no Orca answers the parent's environment is reported as unknown.",
  },
  {
    file: WORKTREE_PARENT_FIELDS,
    scope: "inferCallerCrossStoreParent",
    call: "new RuntimeClient(client.userDataPath, CALLER_PARENT_INFERENCE_BUDGET_MS, null, null)",
    reason:
      "Infers a parent from this machine's Orca for a paired worktree create that names none. The backend adds --no-parent to every such call (command-pinning.ts).",
  },
  {
    file: "src/cli/workspaces/worktree-ps-fleet.ts",
    scope: "createClient",
    call: "new RuntimeClient(undefined, timeoutMs, null, environmentId)",
    reason:
      "Reads worktree.ps from each saved environment the answering runtime leaves out (readWorktreePsAcrossServers). Its callers: worktree ps --since, refused by the pinning table; bot work list, refused unless every saved environment is allowed; bot create --worktree, which Orca refuses through this server (its note in src/catalog/describe/bot-chat-notes.ts): without --offer its CLI refuses it everywhere, and with --offer it runs only from a bot's chat (ORCA_AGENT_SESSION_ID, src/cli/bots/bot-create.ts:125-129, 175-187), a variable the backend never passes.",
    secondRuntimeCommands: ["bot work list"],
    withheldVariables: ["ORCA_AGENT_SESSION_ID"],
  },
];

/** Files that load the client class as a value but build none of the reviewed clients. */
export const REVIEWED_OTHER_IMPORTERS: readonly ReviewedImporter[] = [
  {
    file: "src/cli/bot-automation-eval/bot-automation-eval-orca.ts",
    reason:
      "Replaces the client's call and status methods for Orca's bot automation evaluation (lines 247-268); it builds no client.",
  },
];

const LOCAL_RUNTIME_SEND = "src/cli/runtime/connection/local-runtime-send.ts";
const RECIPE_VM_WAKE_GATE = "src/cli/runtime/pairing/recipe-vm-wake-gate.ts";
const STATUS = "src/cli/runtime/status/status.ts";
/** Why the local client's own calls reach no second runtime. */
const LOCAL_CLIENT_ONLY =
  "Used only by a client that is not remote (src/cli/runtime/client.ts:150-177,229-278): the local target's own client, or one of the reviewed clients that dial this machine's Orca.";
/** Why serve's preflight never runs here. */
const SERVE_ONLY = "Part of serve's preflight; the backend refuses serve (refused-commands.ts).";
/** Why the recipe-VM wake runs. */
const RECIPE_VM_WAKE =
  "worktree activate (worktree.activate, the only wake method, src/shared/remote-runtime/recipe-vm-wake.ts:9) on a paired target whose saved environment is a recipe VM asks the Orca app on this machine for status.get, then runtimeEnvironment.wakeRecipeVm. Allowed: the wake serves the named target only; a failed wake's text can reach the error as untrusted text.";

/** Every direct call of the local transport at the pin, by file, enclosing scope and arguments. */
export const REVIEWED_LOCAL_TRANSPORT_CALLS: readonly ReviewedRuntimeClient[] = [
  {
    file: LOCAL_RUNTIME_SEND,
    scope: "sendLocalRuntimeRequest",
    call: "readMetadata(request.userDataPath)",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: LOCAL_RUNTIME_SEND,
    scope: "sendLocalRuntimeRequest",
    call: "sendRequest<TResult>(metadata, request.method, request.params, request.timeoutMs, request.envelope, expectedRuntimeSource, { classifySocketError: (socketError) => { socketErrorCode = 'code' in socketError ? socketError.code : undefined return runtimeAccessDeniedError(socketError) }, ...(request.requestSelection ? { requestSelection: request.requestSelection } : {}) })",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: LOCAL_RUNTIME_SEND,
    scope: "isGraphReady",
    call: "sendRequest<{ graphStatus?: RuntimeStatus['graphStatus'] }>(metadata, 'status.get', { probe: true }, 1000)",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: "src/cli/runtime/connection/runtime-listener-probe.ts",
    scope: "probeRuntimeListener",
    call: "createConnection(endpoint)",
    reason: SERVE_ONLY,
  },
  {
    file: "src/cli/runtime/connection/runtime-source-fence.ts",
    scope: "createRuntimeSourceFence",
    call: "sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, probeTimeoutMs)",
    reason:
      "Checks that the local runtime is the one that launched the caller's terminal, only for the local client and only when a runtime source stamp is set (lines 57-59, 157-164; src/shared/remote-runtime/host-catalog/runtime-source-env.ts:23-31), and the backend passes none of its variables.",
    withheldVariables: [
      "ORCA_RUNTIME_SOURCE_ID",
      "ORCA_RUNTIME_SOURCE_INCARNATION",
      "ORCA_RUNTIME_SOURCE_PROFILE_PATH",
    ],
  },
  {
    file: "src/cli/runtime/connection/transport.ts",
    scope: "sendRequest",
    call: "createConnection(transport.endpoint)",
    reason: "sendRequest's own socket; every request listed here goes through it.",
  },
  {
    file: RECIPE_VM_WAKE_GATE,
    scope: "askDesktopToWakeRecipeVm",
    call: "readMetadata(userDataPath)",
    reason: RECIPE_VM_WAKE,
  },
  {
    file: RECIPE_VM_WAKE_GATE,
    scope: "askDesktopToWakeRecipeVm",
    call: "sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, DESKTOP_STATUS_TIMEOUT_MS)",
    reason: RECIPE_VM_WAKE,
  },
  {
    file: RECIPE_VM_WAKE_GATE,
    scope: "askDesktopToWakeRecipeVm",
    call: "sendRequest(metadata, RECIPE_VM_WAKE_METHOD, { environment: environmentId }, RECIPE_VM_WAKE_TIMEOUT_MS)",
    reason: RECIPE_VM_WAKE,
  },
  {
    file: "src/cli/runtime/serve/startup/serve-electron-preflight.ts",
    scope: "refuseIfProfileServed",
    call: "deps.readMetadata(userDataPath)",
    reason: SERVE_ONLY,
  },
  {
    file: STATUS,
    scope: "getCliStatus",
    call: "tryReadMetadata(userDataPath, { throwOnAccessDenied: true })",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: STATUS,
    scope: "getCliStatus",
    call: "sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, 1000)",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: STATUS,
    scope: "getOfflineRuntimeAdmission",
    call: "tryReadMetadata(userDataPath)",
    reason: LOCAL_CLIENT_ONLY,
  },
  {
    file: STATUS,
    scope: "getOfflineRuntimeAdmission",
    call: "sendRequest<RuntimeStatus>(metadata, 'status.get', undefined, 1000, undefined, undefined, { classifySocketError: (error) => { const code = 'code' in error ? error.code : undefined return (code === 'EPERM' || code === 'EACCES') && isProcessRunning(metadata.pid) ? runtimeAccessDeniedError(error) : null } })",
    reason: LOCAL_CLIENT_ONLY,
  },
];

/** Why a file loads the endpoint reader's module yet calls none of the local transport. */
const DEFAULT_PATH_ONLY =
  "Imports src/cli/runtime/profile/metadata.js dynamically for getDefaultUserDataPath, the path of this machine's saved pairings; it calls none of the local transport.";

/** Files that load the local transport's modules but make none of the reviewed calls. */
export const REVIEWED_LOCAL_TRANSPORT_IMPORTERS: readonly ReviewedImporter[] = [
  { file: "src/cli/hosts/execution-host-flag.ts", reason: DEFAULT_PATH_ONLY },
  { file: "src/cli/hosts/local-environment-selector.ts", reason: DEFAULT_PATH_ONLY },
  { file: "src/cli/hosts/omitted-host-scope-selectors.ts", reason: DEFAULT_PATH_ONLY },
];

/** One kind of reach: the reviewed sites, and the files that load it without a reviewed site. */
export interface ReviewedReach {
  readonly sites: readonly RuntimeClientConstruction[];
  readonly otherImporters: readonly Pick<ReviewedImporter, "file">[];
}

/** The reviewed runtime clients and the reviewed local-transport calls. */
export interface ReviewedLists {
  readonly clients: ReviewedReach;
  readonly localTransport: ReviewedReach;
}

/** The lists the catalog build checks against. */
export const REVIEWED_LISTS: ReviewedLists = {
  clients: { sites: REVIEWED_RUNTIME_CLIENTS, otherImporters: REVIEWED_OTHER_IMPORTERS },
  localTransport: {
    sites: REVIEWED_LOCAL_TRANSPORT_CALLS,
    otherImporters: REVIEWED_LOCAL_TRANSPORT_IMPORTERS,
  },
};

/** What the scan found that the reviewed lists do not say, and what they say that is gone. */
export interface RuntimeClientDifferences {
  /** Constructions or importing files the lists do not have. */
  readonly unreviewed: readonly string[];
  /** List entries the scan no longer finds. */
  readonly gone: readonly string[];
}

/**
 * Compares the scan of Orca's CLI with the reviewed lists. A construction or call is keyed by its
 * file, scope and arguments; an importing file by its path and what it loads. Each side is a
 * multiset, so a second identical construction is a difference too.
 *
 * @param files - Orca's CLI sources (`readOrcaCliSources`).
 * @param reviewed - The reviewed lists; {@link REVIEWED_LISTS} by default.
 * @returns The differences; both lists are empty when the scan matches.
 */
export function compareRuntimeClients(
  files: readonly OrcaSourceFile[],
  reviewed: ReviewedLists = REVIEWED_LISTS,
): RuntimeClientDifferences {
  const found = [
    ...findRuntimeClientConstructions(files).map(siteKey),
    ...findRuntimeClientImporters(files).map((file) => importerKey(file, CLIENT_LOAD)),
    ...findLocalTransportCalls(files).map(siteKey),
    ...findLocalTransportImporters(files).map((file) => importerKey(file, TRANSPORT_LOAD)),
  ];
  const expected = [
    ...expectedKeys(reviewed.clients, CLIENT_LOAD),
    ...expectedKeys(reviewed.localTransport, TRANSPORT_LOAD),
  ];
  return { unreviewed: without(found, expected), gone: without(expected, found) };
}

/**
 * Fails when the scan of Orca's CLI differs from the reviewed lists.
 *
 * @param files - Orca's CLI sources.
 * @param reviewed - The reviewed lists; {@link REVIEWED_LISTS} by default.
 * @throws Error naming each difference.
 */
export function assertRuntimeClientsReviewed(
  files: readonly OrcaSourceFile[],
  reviewed: ReviewedLists = REVIEWED_LISTS,
): void {
  const { unreviewed, gone } = compareRuntimeClients(files, reviewed);
  if (unreviewed.length === 0 && gone.length === 0) {
    return;
  }
  const lines = [
    ...unreviewed.map((key) => `  not reviewed: ${key}`),
    ...gone.map((key) => `  no longer in Orca: ${key}`),
  ];
  throw new Error(
    `Orca's CLI reaches runtimes in ways the reviewed lists do not match; review each in scripts/build-catalog/runtime-clients.ts:\n${lines.join("\n")}`,
  );
}

/** What an importer of the client class loads. */
const CLIENT_LOAD = "loads RuntimeClient";
/** What an importer of the local transport loads. */
const TRANSPORT_LOAD = "loads the local transport";

/** The keys a reviewed reach expects: each site, and each file that loads it once. */
function expectedKeys(reach: ReviewedReach, load: string): string[] {
  const files = [...reach.sites, ...reach.otherImporters].map((entry) => entry.file);
  return [
    ...reach.sites.map(siteKey),
    ...[...new Set(files)].map((file) => importerKey(file, load)),
  ];
}

/** The key of one construction or call. */
function siteKey(site: RuntimeClientConstruction): string {
  return `${site.file} | ${site.scope} | ${site.call}`;
}

/** The key of one importing file. */
function importerKey(file: string, load: string): string {
  return `${file} | ${load}`;
}

/** The items of `items` left after removing one match from `removed` for each. */
function without(items: readonly string[], removed: readonly string[]): string[] {
  const remaining = [...removed];
  return items.filter((item) => {
    const index = remaining.indexOf(item);
    if (index < 0) {
      return true;
    }
    remaining.splice(index, 1);
    return false;
  });
}
