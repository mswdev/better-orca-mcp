/**
 * The reviewed list of every runtime client Orca's CLI builds, with the reason each one is safe
 * here or the refusal that keeps it from running. The catalog build fails on any difference from
 * what `runtime-client-scan.ts` finds at the pin, so a client a later Orca adds, moves or removes
 * is looked at by a person before the server is built against that Orca.
 *
 * A client reaches a runtime other than the chosen target when Orca's CLI dials this machine's
 * own Orca or a saved environment by itself. The backend refuses the commands that would do so
 * where this server does not serve that runtime (`SECOND_RUNTIME_ROWS` in
 * `src/backend/cli/routed/second-runtime.ts`), or never passes what would reach it.
 */
import {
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
      "Lists this machine's SSH targets only to suggest one when --environment or --host runtime:<id> names no saved environment (src/cli/hosts/execution-host-flag.ts:101,303). The backend passes --environment only with a saved environment's name, and --host only as local or ssh:<id>.",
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
      "Reads worktree.ps from each saved environment the answering runtime leaves out (readWorktreePsAcrossServers). Its callers: worktree ps --since, refused by the pinning table; bot work list, refused unless every saved environment is allowed; bot create --worktree, which runs only from a bot's chat (ORCA_AGENT_SESSION_ID, src/cli/bots/bot-create.ts:125-129), and the backend passes no such variable.",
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

/** The reviewed constructions, and the files that load the class without building one. */
export interface ReviewedLists {
  readonly clients: readonly RuntimeClientConstruction[];
  readonly otherImporters: readonly Pick<ReviewedImporter, "file">[];
}

/** The lists the catalog build checks against. */
export const REVIEWED_LISTS: ReviewedLists = {
  clients: REVIEWED_RUNTIME_CLIENTS,
  otherImporters: REVIEWED_OTHER_IMPORTERS,
};

/** What the scan found that the reviewed lists do not say, and what they say that is gone. */
export interface RuntimeClientDifferences {
  /** Constructions or importing files the lists do not have. */
  readonly unreviewed: readonly string[];
  /** List entries the scan no longer finds. */
  readonly gone: readonly string[];
}

/**
 * Compares the scan of Orca's CLI with the reviewed lists. A construction is keyed by its file,
 * scope and arguments; an importing file by its path. Each side is a multiset, so a second
 * identical construction is a difference too.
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
    ...findRuntimeClientConstructions(files).map(constructionKey),
    ...findRuntimeClientImporters(files).map(importerKey),
  ];
  const expected = [
    ...reviewed.clients.map(constructionKey),
    ...expectedImporters(reviewed).map(importerKey),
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
    `Orca's CLI builds runtime clients the reviewed list does not match; review each in scripts/build-catalog/runtime-clients.ts:\n${lines.join("\n")}`,
  );
}

/** The files the reviewed lists expect to load the class: every building file, and the others. */
function expectedImporters(reviewed: ReviewedLists): string[] {
  const building = reviewed.clients.map((entry) => entry.file);
  const others = reviewed.otherImporters.map((entry) => entry.file);
  return [...new Set([...building, ...others])];
}

/** The key of one construction. */
function constructionKey(construction: RuntimeClientConstruction): string {
  return `${construction.file} | ${construction.scope} | ${construction.call}`;
}

/** The key of one importing file. */
function importerKey(file: string): string {
  return `${file} | loads RuntimeClient`;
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
