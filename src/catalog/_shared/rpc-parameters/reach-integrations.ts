import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for connected services (Jira, Linear, GitHub, GitLab, Bitbucket, hosted reviews and Google) reach, by method, then by parameter. */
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
  valueReach("github.prForBranch", "acceptMergedFallbackPR", {
    kind: "switch",
    raisesTo: "write",
    detail: "lets a merged `fallbackPRNumber` stand as the branch's answer in the persisted cache",
    source: "src/main/github/client/lookup/branch-lookup-resolution.ts:224-237",
  }),
  valueReach("github.prForBranch", "currentHeadOid", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "replaces the worktree's real head in the merged-PR checks, so it can hide or keep a merged PR in the persisted cache",
    source: "src/main/github/client/lookup/branch-lookup-resolution.ts:104-152",
  }),
  valueReach("github.prForBranch", "fallbackPRNumber", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "a PR stored as the branch's answer in the persisted cache when the branch lookup finds none",
    source: "src/main/github/client/lookup/implicit-default-branch-pr.ts:133-170",
  }),
  valueReach("github.prForBranch", "linkedPRNumber", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "a PR fetched by number, with no check that its head is the branch, and stored as the branch's answer in the persisted cache",
    source: "src/main/github/client/lookup/branch-lookup-resolution.ts:154-160",
  }),
  selectorReach("github.prForBranch", "linkedPRUrl", {
    selector: "third-party",
    detail:
      "a pull request link whose repository `linkedPRNumber` is looked up in; its host must be one gh is signed in to, and the answer is stored in the persisted cache",
    source: "src/main/github/client/pull-request-lookup-candidates.ts:44-75",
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
  valueReach("google.bot.connected", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.bot.set", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.calendars", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.create", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.delete", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.get", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.list", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.respond", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.suggestTime", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.calendar.update", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.client.export", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.finishSignIn", "address", {
    kind: "secret",
    detail: "the sign-in's redirect address, which carries Google's one-time authorization code",
    source: "src/main/google/google-connect.ts:262",
  }),
  valueReach("google.client.import", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.client.import", "file", {
    kind: "secret",
    detail: "a Google OAuth client file's text, its secret included, which the runtime stores",
    source: "src/main/google/google-connect.ts:140",
  }),
  valueReach("google.contacts.find", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.default.set", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.disconnect", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.docs.append", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.docs.comment", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.docs.create", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.docs.create", "folder", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "puts the new Doc in that folder, where it takes the folder's sharing",
    source: "src/main/google/google-docs.ts:101",
  }),
  valueReach("google.docs.read", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.docs.replace", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.download", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.list", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.mkdir", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.mkdir", "in", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "puts the new folder in that folder, where it takes the folder's sharing",
    source: "src/main/google/google-drive.ts:148",
  }),
  valueReach("google.drive.move", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.read", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.search", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.share", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.upload", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.drive.upload", "folder", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "puts the new file in that folder, where it takes the folder's sharing",
    source: "src/main/google/google-drive.ts:112",
  }),
  valueReach("google.gmail.attachment", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.gmail.draft", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.gmail.modify", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.gmail.read", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.gmail.search", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.gmail.send", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.sheets.append", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.sheets.create", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.sheets.read", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.sheets.upsert", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.sheets.write", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.signIn.start", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.status", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail:
      "a bot's tool token; it only narrows the call to that bot's accounts, and without it the caller acts as the owner",
    source: "src/main/bots/bot-of-caller.ts:42",
  }),
  valueReach("google.status", "check", {
    kind: "switch",
    raisesTo: "write",
    detail: "probes each account's services and saves what it finds",
    source: "src/main/google/google-connect.ts:190",
  }),
  valueReach("hostedReview.forBranch", "currentHeadOid", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "replaces the worktree's real head in the merged-review checks; it is not part of the cache key, so the answer serves every client's later read",
    source: "src/main/source-control/hosted-review-branch-cache.ts:59-75,253-270",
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
