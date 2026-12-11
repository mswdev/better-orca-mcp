// Stand-in for Orca's handler groups; the lazy modules are never loaded.
export const HANDLER_GROUPS = [
  {
    name: "worktree",
    keys: ["worktree rm", "sheets read"],
    load: async () => (await import("../workspaces/worktree.js")).WORKTREE_HANDLERS,
  },
  {
    name: "account",
    keys: ["account list", "claude-teams"],
    load: async () => (await import("../accounts/account.js")).ACCOUNT_HANDLERS,
  },
];
