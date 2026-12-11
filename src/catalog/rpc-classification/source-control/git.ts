import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Git in a worktree: status, diffs, history, staging, commits, branches and remotes (`git`). Paths are relative to the worktree; the runtime refuses absolute paths and `..`. A method that runs Git's commit, checkout, merge, rebase or push hooks is exec; commands Git can run from configuration on nearly any call (the reference-transaction hook, clean and smudge filters, textconv, fsmonitor) do not raise a class, or all of Git would be exec. */
export const RPC_GIT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:git.abortMerge", "destructive", {
    reason: "Aborts a merge in progress, discarding its conflict resolutions.",
    source: rpcSource("source-control/git/git.ts:73"),
  }),
  entry("rpc:git.abortRebase", "destructive", {
    reason: "Aborts a rebase in progress, discarding its resolutions.",
    source: rpcSource("source-control/git/git.ts:90"),
  }),
  entry("rpc:git.atRiskLocalFiles", "read", {
    reason: "Lists a worktree's local files that removing it would lose.",
    source: rpcSource("source-control/git/git-status-methods.ts:80"),
  }),
  entry("rpc:git.blame", "read", {
    reason: "Shows blame for a file in a worktree.",
    source: rpcSource("source-control/git/git-diff-methods.ts:72"),
  }),
  entry("rpc:git.branchCompare", "read", {
    reason: "Compares a worktree's branch with a base ref.",
    source: rpcSource("source-control/git/git.ts:135"),
  }),
  entry("rpc:git.branchDiff", "read", {
    reason: "Shows a file's diff between a worktree's branch and a base ref.",
    source: rpcSource("source-control/git/git-diff-methods.ts:39"),
  }),
  entry("rpc:git.bulkDiscard", "destructive", {
    reason: "Discards uncommitted changes to several files.",
    source: rpcSource("source-control/git/git.ts:277"),
  }),
  entry("rpc:git.bulkStage", "write", {
    reason: "Stages several files.",
    source: rpcSource("source-control/git/git.ts:237"),
  }),
  entry("rpc:git.bulkUnstage", "write", {
    reason: "Unstages several files.",
    source: rpcSource("source-control/git/git.ts:261"),
  }),
  entry("rpc:git.cancelGenerateCommitMessage", "write", {
    reason: "Cancels a commit message being generated.",
    source: rpcSource("source-control/git/git-commit-message-generation-methods.ts:96"),
  }),
  entry("rpc:git.cancelGeneratePullRequestFields", "write", {
    reason: "Cancels pull request fields being generated.",
    source: rpcSource("source-control/git/git-commit-message-generation-methods.ts:125"),
  }),
  entry("rpc:git.checkIgnored", "read", {
    reason: "Reports which worktree paths Git ignores.",
    source: rpcSource("source-control/git/git.ts:35"),
  }),
  entry("rpc:git.checkout", "exec", {
    reason:
      "Checks out a branch or commit in a worktree; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:118"),
  }),
  entry("rpc:git.cherryPick", "exec", {
    reason:
      "Cherry-picks a commit onto a worktree's branch; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-commit-action-methods.ts:36"),
  }),
  entry("rpc:git.commit", "exec", {
    reason:
      "Commits staged changes with a message; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:220"),
  }),
  entry("rpc:git.commitCompare", "read", {
    reason: "Lists the files a commit changed.",
    source: rpcSource("source-control/git/git.ts:143"),
  }),
  entry("rpc:git.commitDiff", "read", {
    reason: "Shows a file's diff in a commit.",
    source: rpcSource("source-control/git/git-diff-methods.ts:54"),
  }),
  entry("rpc:git.completeMerge", "exec", {
    reason:
      "Completes a merge by committing it; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:83"),
  }),
  entry("rpc:git.conflictOperation", "read", {
    reason: "Reports a merge, rebase or cherry-pick in progress.",
    source: rpcSource("source-control/git/git-status-methods.ts:88"),
  }),
  entry("rpc:git.continueRebase", "exec", {
    reason:
      "Continues or skips a step of a rebase in progress; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:100"),
  }),
  entry("rpc:git.createBranch", "write", {
    reason: "Creates a branch.",
    source: rpcSource("source-control/git/git-commit-action-methods.ts:10"),
  }),
  entry("rpc:git.diff", "read", {
    reason:
      "Shows a file's working-tree or staged diff; the unstaged side reads the worktree file directly and follows symlinks, so a link the worktree holds can lead to any host file.",
    source: rpcSource(
      "source-control/git/git-diff-methods.ts:23",
      "src/main/git/source-control/diffs/file-diff.ts:200",
      "src/main/git/source-control/diffs/git-blob-read.ts:263",
    ),
  }),
  entry("rpc:git.discard", "destructive", {
    reason: "Discards uncommitted changes to a file.",
    source: rpcSource("source-control/git/git.ts:269"),
  }),
  entry("rpc:git.discoverCommitMessageModels", "exec", {
    reason: "Runs an agent CLI to list its models; agentCmdOverrides names the command to run.",
    source: rpcSource("source-control/git/git-commit-message-generation-methods.ts:80"),
  }),
  entry("rpc:git.fastForward", "exec", {
    reason:
      "Fast-forwards a worktree's branch with `git pull --ff-only` and the runtime's Git credentials; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:189", "src/main/git/remotes/remote.ts:157"),
  }),
  entry("rpc:git.fetch", "write", {
    reason:
      "Fetches from a worktree's remote with the runtime's Git credentials; pushTarget can add a remote for a fork on github.com or a host the repository already uses.",
    source: rpcSource(
      "source-control/git/git.ts:161",
      "src/main/git/remotes/worktree-push-target-setup.ts:24",
    ),
  }),
  entry("rpc:git.forkSync", "write", {
    reason:
      "Fetches a fork's parent and updates the fork's default branch, using the runtime's Git credentials.",
    source: rpcSource("source-control/git/git.ts:171"),
  }),
  entry("rpc:git.generateCommitMessage", "exec", {
    reason:
      "Runs the configured text-generation agent on the staged diff to write a commit message; agentCmdOverrides names the command to run.",
    source: rpcSource("source-control/git/git-commit-message-generation-methods.ts:66"),
  }),
  entry("rpc:git.generatePullRequestFields", "exec", {
    reason:
      "Runs the configured text-generation agent to write pull request fields; agentCmdOverrides names the command to run.",
    source: rpcSource("source-control/git/git-commit-message-generation-methods.ts:104"),
  }),
  entry("rpc:git.history", "read", {
    reason: "Lists a worktree's commit history.",
    source: rpcSource("source-control/git/git.ts:50"),
  }),
  entry("rpc:git.localBaseBranchSyncStatus", "read", {
    reason: "Reports whether a repository's local base branch can be synced with its remote.",
    source: rpcSource("source-control/git/git-local-base-branch-sync-methods.ts:34"),
  }),
  entry("rpc:git.localBranches", "read", {
    reason: "Lists local branches.",
    source: rpcSource("source-control/git/git.ts:126"),
  }),
  entry("rpc:git.mutationInFlight", "read", {
    reason: "Reports a Git change in progress in a worktree.",
    source: rpcSource("source-control/git/git.ts:66"),
  }),
  entry("rpc:git.pull", "exec", {
    reason:
      "Pulls from a worktree's remote with the runtime's Git credentials; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:179"),
  }),
  entry("rpc:git.push", "destructive", {
    reason:
      "Pushes a worktree's branch with the runtime's Git credentials, running the pre-push hook; with forceWithLease it can overwrite the remote branch's history, and pushTarget can name another repository on github.com or a host the repository already uses.",
    source: rpcSource("source-control/git/git.ts:207"),
  }),
  entry("rpc:git.rebaseAutoStash", "read", {
    reason: "Reports a rebase's automatic stash.",
    source: rpcSource("source-control/git/git.ts:110"),
  }),
  entry("rpc:git.rebaseFromBase", "exec", {
    reason:
      "Rebases a worktree's branch onto its base; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git.ts:199"),
  }),
  entry("rpc:git.refs", "read", {
    reason: "Searches a worktree's refs.",
    source: rpcSource("source-control/git/git.ts:43"),
  }),
  entry("rpc:git.remoteCommitUrl", "read", {
    reason: "Builds a commit's web URL on its remote.",
    source: rpcSource("source-control/git/git.ts:293"),
  }),
  entry("rpc:git.remoteFileUrl", "read", {
    reason: "Builds a file's web URL on its remote.",
    source: rpcSource("source-control/git/git.ts:285"),
  }),
  entry("rpc:git.resolveConflict", "destructive", {
    reason: "Resolves a conflicted file by taking one side, replacing its working-tree content.",
    source: rpcSource("source-control/git/git.ts:245"),
  }),
  entry("rpc:git.revert", "exec", {
    reason:
      "Reverts a commit with a new commit; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-commit-action-methods.ts:44"),
  }),
  entry("rpc:git.sequencerAbort", "destructive", {
    reason: "Aborts a cherry-pick or revert in progress, discarding its resolutions.",
    source: rpcSource("source-control/git/git-commit-action-methods.ts:26"),
  }),
  entry("rpc:git.sequencerContinue", "exec", {
    reason:
      "Continues a cherry-pick or revert in progress; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-commit-action-methods.ts:18"),
  }),
  entry("rpc:git.stage", "write", {
    reason: "Stages a file.",
    source: rpcSource("source-control/git/git.ts:229"),
  }),
  entry("rpc:git.status", "read", {
    reason: "Reports a worktree's Git status.",
    source: rpcSource("source-control/git/git-status-methods.ts:39"),
  }),
  entry("rpc:git.submoduleStatus", "read", {
    reason: "Reports a submodule's status.",
    source: rpcSource("source-control/git/git-status-methods.ts:22"),
  }),
  entry("rpc:git.switchBranch", "exec", {
    reason:
      "Switches a worktree to another branch; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-branch-methods.ts:6"),
  }),
  entry("rpc:git.syncLocalBaseBranch", "write", {
    reason:
      "Moves a repository's local base branch to its remote's commit with hooks off, keeping a backup branch at the old commit.",
    source: rpcSource(
      "source-control/git/git-local-base-branch-sync-methods.ts:22",
      "src/shared/worktree/base-refs/local-base-branch-sync.ts:60",
    ),
  }),
  entry("rpc:git.taskFolderCommitMember", "exec", {
    reason:
      "Commits in a task folder's member repository, one the host's records name; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-task-folder-methods.ts:50"),
  }),
  entry("rpc:git.taskFolderMemberDiff", "read", {
    reason:
      "Shows a file's diff in a task folder's recorded member repository; the unstaged side follows symlinks, so a link the member holds can lead to any host file.",
    source: rpcSource(
      "source-control/git/git-task-folder-methods.ts:78",
      "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:272",
      "src/main/git/source-control/diffs/file-diff.ts:200",
      "src/main/git/source-control/diffs/git-blob-read.ts:263",
    ),
  }),
  entry("rpc:git.taskFolderPushMember", "exec", {
    reason:
      "Pushes a task folder's member repository with the runtime's Git credentials; it runs the repository's Git hooks, which Orca does not turn off.",
    source: rpcSource("source-control/git/git-task-folder-methods.ts:66"),
  }),
  entry("rpc:git.taskFolderStatus", "read", {
    reason: "Reports the Git status of a task folder's member repositories.",
    source: rpcSource("source-control/git/git-task-folder-methods.ts:35"),
  }),
  entry("rpc:git.undoLocalBaseBranchSync", "write", {
    reason:
      "Moves a repository's local base branch back to its backup from a sync, with hooks off.",
    source: rpcSource(
      "source-control/git/git-local-base-branch-sync-methods.ts:44",
      "src/shared/worktree/base-refs/local-base-branch-sync.ts:60",
    ),
  }),
  entry("rpc:git.unstage", "write", {
    reason: "Unstages a file.",
    source: rpcSource("source-control/git/git.ts:253"),
  }),
  entry("rpc:git.upstreamStatus", "read", {
    reason: "Reports how a worktree's branch stands against its upstream.",
    source: rpcSource("source-control/git/git.ts:151"),
  }),
];
