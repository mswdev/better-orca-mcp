import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for connected services (Jira, Linear, GitHub, GitLab, Bitbucket and hosted reviews) reach, by method, then by parameter. */
export const RPC_INTEGRATION_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("bitbucket.connect", "accessToken", {
    kind: "secret",
    detail: "a Bitbucket access token the runtime stores on the host",
    source: "src/main/runtime/rpc/methods/source-control/bitbucket/bitbucket.ts:13",
  }),
  valueReach("bitbucket.connect", "apiToken", {
    kind: "secret",
    detail: "a Bitbucket API token the runtime stores on the host",
    source: "src/main/runtime/rpc/methods/source-control/bitbucket/bitbucket.ts:13",
  }),
  selectorReach("bitbucket.connect", "baseUrl", {
    selector: "third-party",
    detail:
      "the Bitbucket server the runtime stores and later sends the credential to; the caller chooses the endpoint",
    source: "src/main/runtime/rpc/methods/source-control/bitbucket/bitbucket.ts:13",
  }),
  selectorReach("github.addIssueComment", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.addPRReviewComment", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.addPRReviewCommentReply", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.issue", "ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.listAssignableUsers", "ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.listLabels", "ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.markPRDraft", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.markPRReadyForReview", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.mergePR", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.prCheckDetails", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.prChecks", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.prComments", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.prFileContents", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.prForBranch", "linkedPRUrl", {
    selector: "third-party",
    detail: "a pull request link; its host must be one gh is signed in to",
    source: "src/main/github/client/pull-request-lookup-candidates.ts:45",
  }),
  selectorReach("github.project.addIssueCommentBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.clearItemField", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.deleteIssueCommentBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.listAccessible", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.listAssignableUsersBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.listIssueTypesBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.listLabelsBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.listViews", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.resolveRef", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.updateIssueBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.updateIssueCommentBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.updateIssueTypeBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.updateItemField", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.updatePullRequestBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.viewTable", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.project.workItemDetailsBySlug", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.removePRReviewers", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.repoIssueSource", "repoHostId", {
    selector: "record",
    detail: "picks which host's record of a repository to use",
    source:
      "src/main/runtime/rpc/methods/source-control/github/github-repo-work-item-methods.ts:34",
  }),
  selectorReach("github.requestPRReviewers", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.rerunPRChecks", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.resolveReviewThread", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.setPRAutoMerge", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.setPRCommentReaction", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.setPRFileViewed", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.updateIssue", "ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.updatePR", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.updatePRState", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.updatePRTitle", "prRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.uploadAttachment", "target.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.uploadAttachment", "target.ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.validateAccountBinding", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.workItemByOwnerRepo", "host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("github.workItemDetails", "ownerRepo.host", {
    selector: "third-party",
    detail:
      "a GitHub host; it must be one gh is signed in to, so it picks a sign-in, not an endpoint",
    source:
      "src/main/github/repositories/github-api-repository.ts:186; src/main/github/project-view/project-host-execution.ts:21",
  }),
  selectorReach("gitlab.addIssueComment", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.addMRComment", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.addMRInlineComment", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.jobTrace", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.mergeMR", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.rateLimit", "host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.resolveMRDiscussion", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.retryJob", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.updateIssue", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.updateMR", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.updateMRReviewers", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.updateMRState", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.workItemByPath", "host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  selectorReach("gitlab.workItemDetails", "projectRef.host", {
    selector: "third-party",
    detail:
      "the GitLab host glab sends the runtime's credentials to; the caller chooses the endpoint",
    source: "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
  }),
  valueReach("jira.connect", "apiToken", {
    kind: "secret",
    detail: "a Jira API token the runtime stores on the host",
    source: "src/main/runtime/rpc/methods/integrations/jira/jira.ts:75",
  }),
  selectorReach("jira.connect", "siteUrl", {
    selector: "third-party",
    detail: "the Jira site the runtime connects to and stores; the caller chooses the endpoint",
    source: "src/main/runtime/rpc/methods/integrations/jira/jira.ts:75",
  }),
  valueReach("linear.connect", "apiKey", {
    kind: "secret",
    detail: "a Linear API key the runtime stores on the host",
    source: "src/main/runtime/rpc/methods/integrations/linear/linear.ts:30",
  }),
  pathReach("linear.issueAddComment", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueAttachLink", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueContext", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueCreate", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueRelationWrite", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueSetState", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.issueUpdateTask", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.resolveCurrentIssue", "cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
  pathReach("linear.saveIssue", "context.cwd", {
    access: "probe",
    scope: "recorded",
    detail: "matched as text against the worktrees Orca records; nothing on disk is read",
    source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:300",
  }),
];
