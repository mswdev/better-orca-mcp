import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--worktree` on a workspace read: resolved by reads only. */
const WORKSPACE_SELECTOR_REASON =
  "Names the workspace, resolved by reads only (src/cli/workspace-selection/workspace-selector.ts:98; src/cli/references/reference.ts:47-62).";

/** Which `ports` calls only read: which workspace, or every listener on its host. */
const PORTS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "all",
      reason:
        "Lists every listener the host scan found instead of one workspace's; the scan only lists (src/cli/workspace-ports/ports.ts:168-171).",
    },
    {
      name: "worktree",
      reason:
        "The workspace whose host is scanned, resolved by reads only (src/cli/workspace-ports/ports.ts:101-127).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `reference find` calls only read stored references. */
const REFERENCE_FIND_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "include-archived",
      reason:
        "Also searches archived workspaces (src/main/runtime/workspaces/references/runtime-reference-find.ts:59).",
    },
    {
      name: "limit",
      reason:
        "How many workspaces to return (src/main/runtime/workspaces/references/runtime-reference-find.ts:49).",
    },
    {
      name: "query",
      reason:
        "The review URL or issue key to look for in stored references (src/cli/references/reference.ts:179-187).",
    },
    {
      name: "repo",
      reason:
        "Keeps one repo's workspaces, resolved by a read (src/main/runtime/runtime-workspace-reference-queries.ts:46-53).",
    },
    { name: "worktree", reason: WORKSPACE_SELECTOR_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `reference list` calls only read: which workspace. */
const REFERENCE_LIST_RULE: ArgumentRule = {
  plainFlags: [{ name: "worktree", reason: WORKSPACE_SELECTOR_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/**
 * Which `search` calls only read the host's session index: a search at scope `conversation`, or
 * the index report. Orca's default scope, `all`, also matches the identifier index, the parts of
 * identifiers split from what people and agents wrote, where a pairing link a message quotes lands
 * as lowercased pieces the redactor cannot recognise; so a search without `--scope conversation`
 * is not a read.
 */
const SEARCH_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "agent",
      reason:
        "Keeps one agent's sessions, checked against the known agents (src/cli/session-search/search-command-arguments.ts:59).",
    },
    {
      name: "cursor",
      reason:
        "Continues from an earlier page's cursor; a cursor page is built in the request's scope, whatever the cursor holds (src/cli/session-search/search-command-arguments.ts:144; src/main/ai-vault-search/query/session-search-engine.ts:132-139; src/main/ai-vault-search/query/session-search-snippet.ts:58).",
    },
    {
      name: "index-status",
      reason:
        "Reads the index report instead of searching; with any search flag, a query included, the CLI refuses before any call (src/cli/session-search/search-command-arguments.ts:19-31,129-139; src/cli/session-search/search.ts:38-40).",
    },
    {
      name: "limit",
      reason: "How many hits per page (src/cli/session-search/search-command-arguments.ts:143).",
    },
    {
      name: "path",
      reason:
        "A literal path that filters results; nothing is opened (src/cli/session-search/search-command-arguments.ts:74; src/cli/specs/search.ts).",
    },
    {
      name: "query",
      reason: "The text to search for (src/cli/session-search/search-command-arguments.ts:103).",
    },
    {
      name: "scope",
      reason:
        "Plain only as exactly conversation, which matches only the user and assistant columns; all, an empty value (dropped, so the default all) or the flag twice (the last wins) is not (src/cli/session-search/search-command-arguments.ts:142; src/cli/arguments/flags.ts:70-77; src/cli/arguments/args.ts:28-44; src/main/ai-vault-search/query/session-search-query-planner.ts:100-105).",
      plainValue: "conversation-scope",
    },
    {
      name: "since",
      reason:
        "Keeps sessions after a timestamp (src/cli/session-search/search-command-arguments.ts:89).",
    },
    {
      name: "sort",
      reason:
        "relevance or newest, checked by the CLI (src/cli/session-search/search-command-arguments.ts:119).",
    },
  ],
  otherFlags: [
    {
      name: "debug",
      reason:
        "Adds the planner's report: the stage that matched (phrase, AND, OR or a typo repair), the scope and any repaired words (src/main/ai-vault-search/session-search-service.ts:77-93; src/main/ai-vault-search/query/session-search-engine.ts:196-203).",
    },
    {
      name: "fresh",
      reason:
        "Starts a full reindex sweep of the host's session index and waits up to five seconds for it (src/cli/session-search/search-command-arguments.ts:151; src/main/ai-vault-search/session-search-instance.ts:155-164).",
    },
  ],
  otherwise: "write",
  requiresOneOf: ["scope", "index-status"],
};

/** `status` takes no flags of its own; any flag a later Orca adds is not trusted. */
const STATUS_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** `workspace cleanup preview` takes no flags of its own; any flag a later Orca adds is not trusted. */
const CLEANUP_PREVIEW_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Classification of workspace files, references, cleanup, ports, search and status, one row per command path and alias. */
export const WORKSPACE_ROWS: readonly ClassificationEntry[] = [
  entry("cli:file diff", "write", {
    reason:
      "Opens a diff tab in the workspace's Orca view; changes view state only (files.openDiff).",
    source: "src/cli/specs/file.ts:26; src/cli/files/file.ts",
  }),
  entry("cli:file open", "write", {
    reason: "Opens a file tab in the workspace's Orca view; changes view state only (files.open).",
    source: "src/cli/specs/file.ts:6; src/cli/files/file.ts",
  }),
  entry("cli:file open-changed", "write", {
    reason: "Opens every changed file as a tab in Orca's view; changes view state only.",
    source: "src/cli/specs/file.ts:43; src/cli/files/file.ts",
  }),
  entry("cli:ports", "read", {
    reason:
      "Lists the ports listening where a workspace runs, a host Orca resolves itself from the workspace (worktree.show, then workspacePorts.scanHost); --all prints every workspace's ports from the same scan. The scan refreshes data Orca derives itself: a workspace's port no longer listening loses the address its terminal output advertised, for every client of the host, until new output brings it back. The caller picks the workspace, not what is evicted, so it stays read.",
    source:
      "src/cli/specs/ports.ts:6; src/cli/workspace-ports/ports.ts:120-140,166-176; src/main/runtime/workspaces/ports/runtime-workspace-port-operations.ts:30-35; src/main/ports/local-workspace-port-scanner.ts:83-86; src/main/ports/advertised-url-reconciliation.ts:43-77",
    argumentRule: PORTS_RULE,
  }),
  entry("cli:reference add", "write", {
    reason:
      "Attaches review or issue links to a workspace's metadata (worktree.set, folderWorkspace.update).",
    source: "src/cli/specs/reference.ts:12; src/cli/references/reference.ts",
  }),
  entry("cli:reference find", "read", {
    reason: "Finds workspaces and agents linked to a review or issue (reference.find).",
    source: "src/cli/specs/reference.ts:44; src/cli/references/reference.ts",
    argumentRule: REFERENCE_FIND_RULE,
  }),
  entry("cli:reference list", "read", {
    reason: "Lists the links attached to a workspace (reference.list).",
    source: "src/cli/specs/reference.ts:6; src/cli/references/reference.ts",
    argumentRule: REFERENCE_LIST_RULE,
  }),
  entry("cli:reference remove", "write", {
    reason:
      "Detaches review or issue links from a workspace's metadata; they can be attached again.",
    source: "src/cli/specs/reference.ts:30; src/cli/references/reference.ts",
  }),
  entry("cli:reference rm", "write", {
    reason: "Alias of reference remove.",
    source:
      "src/cli/specs/reference.ts:30; src/cli/references/reference.ts (alias of reference remove)",
  }),
  entry("cli:search", "read", {
    reason:
      "Searches indexed session text (aiVault.searchSessions) or reads the index report (aiVault.searchStatus). Only --scope conversation keeps a search a read: Orca's default, all, also matches the identifier index, where a pairing link a message quoted lands in pieces the redactor cannot recognise; --fresh starts a full reindex and --debug names the stage that matched, so both are write.",
    source:
      "src/cli/specs/search.ts:7; src/cli/session-search/search.ts:34-47; src/cli/session-search/search-command-arguments.ts:129-157; src/main/ai-vault-search/query/session-search-engine.ts:110; src/main/ai-vault-search/query/session-search-query-planner.ts:100-105; src/main/ai-vault-search/storage/session-search-message-rows.ts:96-99; src/main/ai-vault-search/storage/session-search-identifier-split.ts",
    argumentRule: SEARCH_RULE,
  }),
  entry("cli:status", "read", {
    reason:
      "Reports app, runtime and graph readiness (status.get) and the caller's own orchestration identity (orchestration.callerShow); changes nothing.",
    source:
      "src/cli/specs/core.ts:25; src/cli/runtime/commands/cli-lifecycle-handlers.ts:160-174; src/cli/runtime/client.ts:229-265; src/cli/runtime/status/status.ts:23-45; src/cli/runtime/status/status-caller.ts:25-31",
    argumentRule: STATUS_RULE,
  }),
  entry("cli:workspace cleanup preview", "read", {
    reason:
      "Shows what the cleanup rules would remove; removes nothing (workspaceCleanup.preview).",
    source:
      "src/cli/specs/workspace-cleanup.ts:9; src/cli/workspaces/workspace-cleanup.ts; src/cli/workspaces/workspace-cleanup.ts:55",
    argumentRule: CLEANUP_PREVIEW_RULE,
  }),
  entry("cli:workspace cleanup report", "write", {
    reason:
      "Shows past cleanup runs and the next due time (workspaceCleanup.report). Asked while a cleanup runs, it records that the run was reported running, which makes Orca send the run's finish notice when it ends, even for a run it would not otherwise announce.",
    source:
      "src/cli/specs/workspace-cleanup.ts:33; src/cli/workspaces/workspace-cleanup.ts:82-88; src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:77-81; src/main/workspaces/cleanup/workspace-cleanup-runner.ts:155-160,316-325",
  }),
  entry("cli:workspace cleanup run", "destructive", {
    reason:
      "Runs the cleanup rules now, removing workspaces; Orca marks it destructive (workspaceCleanup.runNow).",
    source: "src/cli/specs/workspace-cleanup.ts:20; src/cli/workspaces/workspace-cleanup.ts",
  }),
];
