import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for Git (`git`) reach, by method, then by parameter. */
export const RPC_GIT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  pathReach("git.blame", "filePath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.branchDiff", "filePath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.branchDiff", "oldPath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.bulkDiscard", "filePaths", { access: "write", scope: "git-pathspec" }),
  pathReach("git.bulkStage", "filePaths", { access: "write", scope: "git-pathspec" }),
  pathReach("git.bulkUnstage", "filePaths", { access: "write", scope: "git-pathspec" }),
  pathReach("git.checkIgnored", "paths", {
    access: "probe",
    scope: "git-pathspec",
    source: "src/main/git/source-control/ignores/check-ignored-paths.ts:23",
  }),
  pathReach("git.commitDiff", "filePath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.commitDiff", "oldPath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.diff", "filePath", { access: "read", scope: "worktree-links-followed" }),
  pathReach("git.diff", "oldPath", { access: "read", scope: "git-pathspec" }),
  pathReach("git.discard", "filePath", { access: "write", scope: "git-pathspec" }),
  valueReach("git.discoverCommitMessageModels", "agentCmdOverrides", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:80",
  }),
  selectorReach("git.fastForward", "pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.fastForward", "pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.fetch", "pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.fetch", "pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.forkSync", "expectedUpstream.host", {
    selector: "third-party",
    detail: "the Git host the fork's upstream must be on",
    source: "src/main/runtime/rpc/methods/source-control/git/git.ts:171",
  }),
  valueReach("git.generateCommitMessage", "agentCmdOverrides", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generateCommitMessage", "commitMessageAi.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generateCommitMessage", "sourceControlAi.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generateCommitMessage", "sourceControlAiResolvedParams.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generateCommitMessage", "sourceControlAiResolvedParams.agentCommandOverride", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generateCommitMessage", "sourceControlAiResolvedParams.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:66",
  }),
  valueReach("git.generatePullRequestFields", "agentCmdOverrides", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
  }),
  valueReach("git.generatePullRequestFields", "commitMessageAi.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
  }),
  valueReach("git.generatePullRequestFields", "sourceControlAi.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
  }),
  valueReach("git.generatePullRequestFields", "sourceControlAiResolvedParams.agentArgs", {
    kind: "command",
    detail: "arguments for the command the runtime starts",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
  }),
  valueReach(
    "git.generatePullRequestFields",
    "sourceControlAiResolvedParams.agentCommandOverride",
    {
      kind: "command",
      detail: "names the agent command the runtime runs",
      source:
        "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
    },
  ),
  valueReach("git.generatePullRequestFields", "sourceControlAiResolvedParams.customAgentCommand", {
    kind: "command",
    detail: "names the agent command the runtime runs",
    source:
      "src/main/runtime/rpc/methods/source-control/git/git-commit-message-generation-methods.ts:104",
  }),
  selectorReach("git.pull", "pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.pull", "pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  valueReach("git.push", "forceWithLease", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "can overwrite the remote branch's history",
    source: "src/main/runtime/rpc/methods/source-control/git/git.ts:207",
  }),
  selectorReach("git.push", "pushTarget.remoteName", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  selectorReach("git.push", "pushTarget.remoteUrl", {
    selector: "third-party",
    detail: "a fork remote on github.com or a host the repository already uses",
    source: "src/main/git/remotes/worktree-push-target-setup.ts:24",
  }),
  pathReach("git.resolveConflict", "filePath", { access: "write", scope: "git-pathspec" }),
  pathReach("git.stage", "filePath", { access: "write", scope: "git-pathspec" }),
  pathReach("git.submoduleStatus", "submodulePath", { access: "read", scope: "submodule" }),
  pathReach("git.taskFolderCommitMember", "memberRootPath", {
    access: "write",
    scope: "recorded",
    detail: "must equal a member root the task folder records",
    source: "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:272",
  }),
  pathReach("git.taskFolderMemberDiff", "filePath", {
    access: "read",
    scope: "worktree-links-followed",
    detail:
      "relative to the recorded member; absolute paths, `..` and `.git` refused; the unstaged side follows links",
    source:
      "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:280; src/main/git/source-control/diffs/git-blob-read.ts:263",
  }),
  pathReach("git.taskFolderMemberDiff", "memberRootPath", {
    access: "read",
    scope: "recorded",
    detail: "must equal a member root the task folder records",
    source: "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:272",
  }),
  pathReach("git.taskFolderPushMember", "memberRootPath", {
    access: "write",
    scope: "recorded",
    detail: "must equal a member root the task folder records",
    source: "src/main/runtime/workspaces/task-folder/project-worktree-companion-actions.ts:272",
  }),
  pathReach("git.unstage", "filePath", { access: "write", scope: "git-pathspec" }),
  selectorReach("git.upstreamStatus", "pushTarget.remoteName", {
    selector: "record",
    detail: "names the push target whose local tracking refs are read",
    source: "src/main/runtime/rpc/methods/source-control/git/git.ts:151",
  }),
  selectorReach("git.upstreamStatus", "pushTarget.remoteUrl", {
    selector: "record",
    detail: "names the push target whose local tracking refs are read",
    source: "src/main/runtime/rpc/methods/source-control/git/git.ts:151",
  }),
];
