/**
 * TEST SUPPORT ONLY: removes the worktrees a test file created, so repeated runs on one harness
 * server do not pile up workspaces. Other suites list every worktree, and a long list changes
 * their answers (the product's CLI backend pages a large result).
 */
import { onHarness } from "./harness-client.js";

/** Worktrees created by this test file and not yet removed. */
const createdWorktreeIds = new Set<string>();

/**
 * Remembers a worktree to remove after the file.
 *
 * @param worktreeId - The worktree id, `<repo id>::<path>`.
 */
export function rememberWorktree(worktreeId: string): void {
  createdWorktreeIds.add(worktreeId);
}

/**
 * Removes every remembered worktree, one at a time, with `--force` (it stops the stubs in them)
 * and `--delete-branch` (Orca deletes a branch only when it can prove it merged).
 *
 * @throws Error naming the worktrees Orca would not remove, after trying every one.
 */
export async function removeCreatedWorktrees(): Promise<void> {
  const failures: string[] = [];
  for (const worktreeId of createdWorktreeIds) {
    const answer = await onHarness([
      "worktree",
      "rm",
      `--worktree=id:${worktreeId}`,
      "--force",
      "--delete-branch",
    ]);
    if (!answer.envelope.ok) {
      failures.push(`${worktreeId}: ${answer.envelope.error?.code ?? "unknown error"}`);
    }
  }
  createdWorktreeIds.clear();
  if (failures.length > 0) {
    throw new Error(`could not remove test worktrees: ${failures.join(", ")}`);
  }
}
