import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `worktree current` takes no flags of its own; any flag a later Orca adds is not trusted. */
const WORKTREE_CURRENT_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `worktree list` calls only read: a repo filter and a page size. */
const WORKTREE_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "limit",
      reason: "How many worktrees to list (src/cli/workspaces/worktree.ts:90).",
    },
    {
      name: "repo",
      reason: "Keeps one repo's worktrees (src/cli/workspaces/worktree.ts:89).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `worktree ps` calls only read this target's workspaces. */
const WORKTREE_PS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "agent-wait",
      reason:
        "Adds the terminal show wait verdict to each agent row (src/cli/workspaces/worktree-ps.ts:29; src/main/runtime/workspaces/process-listing/runtime-worktree-agent-row-waits.ts:6-38).",
    },
    {
      name: "limit",
      reason: "How many workspaces to list (src/cli/workspaces/worktree-ps.ts:25-28).",
    },
  ],
  otherFlags: [
    {
      name: "since",
      reason:
        "Also reads every paired server's workspaces (src/cli/workspaces/worktree-ps.ts:31-35); the backend refuses it.",
    },
  ],
  otherwise: "write",
};

/** Which `worktree show` calls only read: which workspace. */
const WORKTREE_SHOW_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "worktree",
      reason:
        "The workspace to show, resolved by reads only (src/cli/workspaces/worktree.ts:96-100; src/cli/workspace-selection/workspace-selector.ts).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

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
    argumentRule: WORKTREE_CURRENT_RULE,
  }),
  entry("cli:worktree delete", "destructive", {
    reason: "Alias of worktree rm.",
    source: "src/cli/specs/core.ts:84; src/cli/workspaces/worktree.ts (alias of worktree rm)",
  }),
  entry("cli:worktree list", "read", {
    reason: "Lists worktrees.",
    source: "src/cli/specs/core.ts:48",
    argumentRule: WORKTREE_LIST_RULE,
  }),
  entry("cli:worktree ps", "read", {
    reason: "Summarises worktrees and the agents in them.",
    source: "src/cli/specs/core.ts:111",
    argumentRule: WORKTREE_PS_RULE,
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
    argumentRule: WORKTREE_SHOW_RULE,
  }),
];
