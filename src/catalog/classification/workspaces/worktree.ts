import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca worktree`, one row per command path and alias. */
export const WORKTREE_ROWS: readonly ClassificationEntry[] = [
  entry("cli:worktree activate", "exec", {
    reason:
      "Opens a worktree on its host and wakes a sleeping recipe VM, which runs the recipe's start scripts (worktree.activate).",
    source: "src/cli/specs/core.ts:61; src/cli/workspaces/worktree-activate.ts",
  }),
  entry("cli:worktree create", "exec", {
    reason: "Creates a checkout and can run its setup scripts and hooks and launch an agent.",
    source: "src/cli/specs/worktree-create.ts:5",
  }),
  entry("cli:worktree current", "read", {
    reason: "Shows the worktree for the CLI's current directory.",
    source: "src/cli/specs/core.ts:72; src/cli/workspaces/worktree.ts",
  }),
  entry("cli:worktree delete", "destructive", {
    reason: "Alias of worktree rm.",
    source: "src/cli/specs/core.ts:84; src/cli/workspaces/worktree.ts (alias of worktree rm)",
  }),
  entry("cli:worktree list", "read", {
    reason: "Lists worktrees.",
    source: "src/cli/specs/core.ts:48",
  }),
  entry("cli:worktree ps", "read", {
    reason: "Summarises worktrees and the agents in them.",
    source: "src/cli/specs/core.ts:111",
  }),
  entry("cli:worktree remove", "destructive", {
    reason: "Alias of worktree rm.",
    source: "src/cli/specs/core.ts:84; src/cli/workspaces/worktree.ts (alias of worktree rm)",
  }),
  entry("cli:worktree rm", "destructive", {
    reason:
      "Removes a worktree or folder workspace, optionally deleting its branch; Orca marks it destructive (worktree.rm).",
    source: "src/cli/specs/core.ts:84; src/cli/workspaces/worktree.ts",
  }),
  entry("cli:worktree set", "write", {
    reason:
      "Changes a worktree's Orca metadata: name, comment, links, status, parent (worktree.set).",
    source: "src/cli/specs/worktree-set.ts:5; src/cli/workspaces/worktree.ts",
  }),
  entry("cli:worktree show", "read", {
    reason: "Shows one worktree.",
    source: "src/cli/specs/core.ts:55",
  }),
];
