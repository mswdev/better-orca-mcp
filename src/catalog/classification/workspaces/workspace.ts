import { type ClassificationEntry, entry } from "../../classification-row.js";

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
      "Lists the listening ports Orca detected for a workspace (workspacePorts.scanHost only reads).",
    source: "src/cli/specs/ports.ts:6; src/cli/workspace-ports/ports.ts",
  }),
  entry("cli:reference add", "write", {
    reason:
      "Attaches review or issue links to a workspace's metadata (worktree.set, folderWorkspace.update).",
    source: "src/cli/specs/reference.ts:12; src/cli/references/reference.ts",
  }),
  entry("cli:reference find", "read", {
    reason: "Finds workspaces and agents linked to a review or issue (reference.find).",
    source: "src/cli/specs/reference.ts:44; src/cli/references/reference.ts",
  }),
  entry("cli:reference list", "read", {
    reason: "Lists the links attached to a workspace (reference.list).",
    source: "src/cli/specs/reference.ts:6; src/cli/references/reference.ts",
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
    reason: "Searches indexed session text; --fresh only waits for the index.",
    source: "src/cli/specs/search.ts:7",
  }),
  entry("cli:status", "read", {
    reason: "Reports app, runtime and graph readiness; changes nothing.",
    source: "src/cli/specs/core.ts:25",
  }),
  entry("cli:workspace cleanup preview", "read", {
    reason:
      "Shows what the cleanup rules would remove; removes nothing (workspaceCleanup.preview).",
    source:
      "src/cli/specs/workspace-cleanup.ts:9; src/cli/workspaces/workspace-cleanup.ts; src/cli/workspaces/workspace-cleanup.ts:55",
  }),
  entry("cli:workspace cleanup report", "read", {
    reason: "Shows past cleanup runs and the next due time (workspaceCleanup.report).",
    source: "src/cli/specs/workspace-cleanup.ts:33; src/cli/workspaces/workspace-cleanup.ts",
  }),
  entry("cli:workspace cleanup run", "destructive", {
    reason:
      "Runs the cleanup rules now, removing workspaces; Orca marks it destructive (workspaceCleanup.runNow).",
    source: "src/cli/specs/workspace-cleanup.ts:20; src/cli/workspaces/workspace-cleanup.ts",
  }),
];
