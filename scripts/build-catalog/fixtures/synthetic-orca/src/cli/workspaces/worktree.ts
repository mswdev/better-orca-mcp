// A lazily loaded handler module; the catalog builder reads its text and never runs it.
export const WORKTREE_HANDLERS = {
  "worktree rm": async () => undefined,
};
