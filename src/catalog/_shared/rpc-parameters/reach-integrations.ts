import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for connected services (Jira, Linear, GitLab, Bitbucket and hosted reviews) reach, by method, then by parameter. */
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
