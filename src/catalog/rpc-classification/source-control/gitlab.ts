import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of GitLab (`gitlab`). Calls run `glab` with the runtime's own GitLab sign-in, for the project the repository's remote names. A `projectRef` or `host` parameter names the GitLab host instead, and glab sends the runtime's credentials there (`--hostname`, `src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212`), so a method that takes one is not read. */
export const RPC_GITLAB_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:gitlab.addIssueComment", "write", {
    reason: "Comments on a GitLab issue.",
    source: rpcSource("source-control/gitlab/gitlab.ts:125"),
  }),
  entry("rpc:gitlab.addMRComment", "write", {
    reason: "Comments on a GitLab merge request.",
    source: rpcSource("source-control/gitlab/gitlab.ts:133"),
  }),
  entry("rpc:gitlab.addMRInlineComment", "write", {
    reason: "Comments on a line of a GitLab merge request's diff.",
    source: rpcSource("source-control/gitlab/gitlab.ts:141"),
  }),
  entry("rpc:gitlab.createIssue", "write", {
    reason: "Creates a GitLab issue.",
    source: rpcSource("source-control/gitlab/gitlab.ts:109"),
  }),
  entry("rpc:gitlab.diagnoseAuth", "read", {
    reason:
      "Reports whether glab is installed and signed in, the hosts it knows, and which token variable the runtime has, by name only; changes nothing.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:81",
      "src/main/gitlab/requests/gitlab-auth-and-rate-limit.ts",
    ),
  }),
  entry("rpc:gitlab.jobTrace", "write", {
    reason:
      "Returns a CI job's log; `projectRef.host` lets the caller choose the GitLab host glab sends the runtime's credentials to, so it is not read.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:163",
      "src/main/gitlab/pipelines/pipeline-job-mutations.ts:58",
      "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
    ),
  }),
  entry("rpc:gitlab.listAssignableUsers", "read", {
    reason: "Lists the users a GitLab project's issues can be assigned to; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:102"),
  }),
  entry("rpc:gitlab.listIssues", "read", {
    reason: "Lists a GitLab project's issues; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:58"),
  }),
  entry("rpc:gitlab.listLabels", "read", {
    reason: "Lists a GitLab project's labels; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:95"),
  }),
  entry("rpc:gitlab.listMRs", "read", {
    reason: "Lists a GitLab project's merge requests; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:29"),
  }),
  entry("rpc:gitlab.listWorkItems", "read", {
    reason: "Lists a GitLab project's issues and merge requests together; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:44"),
  }),
  entry("rpc:gitlab.mergeMR", "destructive", {
    reason: "Merges a GitLab merge request into its target branch, which only a revert undoes.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:185",
      "src/main/gitlab/merge-requests/merge-request-state-mutations.ts:92",
    ),
  }),
  entry("rpc:gitlab.rateLimit", "write", {
    reason:
      "Shows GitLab's rate limit; `host` lets the caller choose the GitLab host glab sends the runtime's credentials to, so it is not read.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:88",
      "src/main/gitlab/requests/gitlab-auth-and-rate-limit.ts",
    ),
  }),
  entry("rpc:gitlab.resolveMRDiscussion", "write", {
    reason: "Resolves or reopens a discussion on a GitLab merge request.",
    source: rpcSource("source-control/gitlab/gitlab.ts:149"),
  }),
  entry("rpc:gitlab.retryJob", "exec", {
    reason:
      "Runs a CI job again on the project's runners, doing whatever that job does, a deploy included.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:177",
      "src/main/gitlab/pipelines/pipeline-job-mutations.ts:102",
    ),
  }),
  entry("rpc:gitlab.todos", "read", {
    reason: "Lists the viewer's GitLab to-do items for the project; changes nothing.",
    source: rpcSource("source-control/gitlab/gitlab.ts:74"),
  }),
  entry("rpc:gitlab.updateIssue", "write", {
    reason: "Changes a GitLab issue, including closing or reopening it.",
    source: rpcSource("source-control/gitlab/gitlab.ts:117"),
  }),
  entry("rpc:gitlab.updateMR", "write", {
    reason: "Changes a GitLab merge request's title, description or other fields.",
    source: rpcSource("source-control/gitlab/gitlab.ts:201"),
  }),
  entry("rpc:gitlab.updateMRReviewers", "write", {
    reason: "Sets a GitLab merge request's reviewers.",
    source: rpcSource("source-control/gitlab/gitlab.ts:209"),
  }),
  entry("rpc:gitlab.updateMRState", "write", {
    reason: "Closes or reopens a GitLab merge request.",
    source: rpcSource("source-control/gitlab/gitlab.ts:193"),
  }),
  entry("rpc:gitlab.workItemByPath", "write", {
    reason:
      "Shows a GitLab issue or merge request named by host and project path; the caller chooses the GitLab host glab sends the runtime's credentials to, so it is not read.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:237",
      "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
    ),
  }),
  entry("rpc:gitlab.workItemDetails", "write", {
    reason:
      "Shows a GitLab issue or merge request with its discussions; `projectRef.host` lets the caller choose the GitLab host glab sends the runtime's credentials to, so it is not read.",
    source: rpcSource(
      "source-control/gitlab/gitlab.ts:222",
      "src/main/gitlab/projects/gitlab-project-ref-resolution.ts:212",
    ),
  }),
];
