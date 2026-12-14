import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's worktrees: create, list, change, archive and remove (`worktree`). */
export const RPC_WORKTREE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:worktree.activate", "exec", {
    reason:
      "Opens a worktree on its host and wakes a sleeping recipe VM, which runs the recipe's start scripts.",
    source: rpcSource("workspaces/worktree.ts:94"),
  }),
  entry("rpc:worktree.adoptProvisionedRoot", "write", {
    reason: "Registers a checkout a recipe provisioned at a caller-named path as a worktree.",
    source: rpcSource("workspaces/worktree-provisioned-root-method.ts:6"),
  }),
  entry("rpc:worktree.archive", "destructive", {
    reason:
      "Archives a worktree: removes its checkout and runs its archive hooks, keeping the branch.",
    source: rpcSource("workspaces/worktree-archive-methods.ts:15"),
  }),
  entry("rpc:worktree.autoName.availability", "read", {
    reason: "Reports whether naming a worktree's branch from its first work can be retried.",
    source: rpcSource("src/main/runtime/rpc/methods/workspaces/worktree-auto-name-methods.ts:23"),
  }),
  entry("rpc:worktree.autoName.dismiss", "write", {
    reason: "Dismisses the offer to name a worktree's branch from its first work.",
    source: rpcSource("src/main/runtime/rpc/methods/workspaces/worktree-auto-name-methods.ts:42"),
  }),
  entry("rpc:worktree.autoName.retry", "exec", {
    reason:
      "Runs the configured text-generation agent to name a worktree's branch, then renames the branch.",
    source: rpcSource("src/main/runtime/rpc/methods/workspaces/worktree-auto-name-methods.ts:34"),
  }),
  entry("rpc:worktree.autoName.wait", "read", {
    reason: "Waits for a branch-naming attempt to finish.",
    source: rpcSource("src/main/runtime/rpc/methods/workspaces/worktree-auto-name-methods.ts:52"),
  }),
  entry("rpc:worktree.create", "exec", {
    reason:
      "Creates a worktree and can run its setup, hooks, a startup command or an agent. `callerTerminalHandle` and `callerAgentSessionId` can name any terminal or session, which choose the parent and the recorded creator.",
    source: rpcSource("workspaces/worktree.ts:112"),
  }),
  entry("rpc:worktree.detectedList", "read", {
    reason: "Lists the worktrees Git reports for a repository.",
    source: rpcSource("workspaces/worktree-catalog-methods.ts:105"),
  }),
  entry("rpc:worktree.forceDeleteBranch", "destructive", {
    reason: "Force-deletes a removed worktree's preserved branch.",
    source: rpcSource("workspaces/worktree.ts:271"),
  }),
  entry("rpc:worktree.lineageList", "read", {
    reason: "Lists worktree and workspace parent links.",
    source: rpcSource("workspaces/worktree.ts:69"),
  }),
  entry("rpc:worktree.list", "read", {
    reason: "Lists managed worktrees.",
    source: rpcSource("workspaces/worktree-catalog-methods.ts:80"),
  }),
  entry("rpc:worktree.listRetiredNames", "read", {
    reason: "Lists names retired from a repository's worktrees.",
    source: rpcSource("workspaces/worktree-catalog-methods.ts:98"),
  }),
  entry("rpc:worktree.persistSortOrder", "write", {
    reason: "Saves the order of worktrees in the sidebar.",
    source: rpcSource("workspaces/worktree.ts:180"),
  }),
  entry("rpc:worktree.prefetchCreateBase", "write", {
    reason:
      "Fetches a new worktree's base branch from the repository's remote, using the runtime's Git credentials.",
    source: rpcSource("workspaces/worktree.ts:167"),
  }),
  entry("rpc:worktree.previewNestedRemoval", "read", {
    reason: "Lists the nested worktrees removing a worktree would also remove.",
    source: rpcSource("workspaces/worktree.ts:261"),
  }),
  entry("rpc:worktree.ps", "read", {
    reason: "Lists worktrees with their terminals and agents.",
    source: rpcSource("workspaces/worktree-catalog-methods.ts:28"),
  }),
  entry("rpc:worktree.releaseBotHome", "write", {
    reason: "Removes the parent links and owners recorded for a bot's home workspace.",
    source: rpcSource("bots-home-release.ts:50"),
  }),
  entry("rpc:worktree.resolveCallerParent", "read", {
    reason:
      "Resolves which workspace a caller's terminal belongs to, for a child in another store. `callerTerminalHandle` can name any terminal.",
    source: rpcSource("workspaces/worktree.ts:82"),
  }),
  entry("rpc:worktree.resolveMrBase", "write", {
    reason:
      "Resolves a GitLab merge request's base, fetching its refs from the remote; it can boot a stopped WSL distro.",
    source: rpcSource("workspaces/worktree.ts:201"),
  }),
  entry("rpc:worktree.resolvePrBase", "write", {
    reason:
      "Resolves a GitHub pull request's base, fetching its head from the remote; it can boot a stopped WSL distro.",
    source: rpcSource("workspaces/worktree.ts:187"),
  }),
  entry("rpc:worktree.restore", "exec", {
    reason: "Restores an archived worktree's checkout and can run its setup.",
    source: rpcSource("workspaces/worktree-archive-methods.ts:39"),
  }),
  entry("rpc:worktree.rm", "destructive", {
    reason: "Removes a worktree, optionally its branch and its recipe host, running its hooks.",
    source: rpcSource("workspaces/worktree.ts:215"),
  }),
  entry("rpc:worktree.runApprovedSetup", "exec", {
    reason: "Runs a worktree's approved setup script.",
    source: rpcSource("workspaces/worktree.ts:60"),
  }),
  entry("rpc:worktree.set", "write", {
    reason: "Changes a worktree's Orca metadata: name, comment, links, status, order and parent.",
    source: rpcSource("workspaces/worktree-set-method.ts:7"),
  }),
  entry("rpc:worktree.show", "read", {
    reason: "Shows a worktree.",
    source: rpcSource("workspaces/worktree-show-method.ts:5"),
  }),
  entry("rpc:worktree.sleep", "destructive", {
    reason: "Puts a worktree to sleep, ending its terminals' processes.",
    source: rpcSource("workspaces/worktree-sleep-method.ts:5"),
  }),
  entry("rpc:worktree.teardownMissingTerminals", "destructive", {
    reason: "Stops the terminals of worktrees Git no longer registers, ending their processes.",
    source: rpcSource("workspaces/worktree.ts:49"),
  }),
];
