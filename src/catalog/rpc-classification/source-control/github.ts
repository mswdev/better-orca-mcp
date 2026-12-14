import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of GitHub (`github`). Calls run `gh` with the runtime's own GitHub sign-in. A caller-named host (`host`, or the `host` of `prRepo` or `ownerRepo`) must be one gh is signed in to (`src/main/github/repositories/github-api-repository.ts:186`, `src/main/github/project-view/project-host-execution.ts:21`), so it picks a sign-in, not an endpoint. A read that asks GitHub for rendered bodies returns signed links to private images (`bodyImageUrls`, `src/main/github/attachments/body-image-urls.ts:102`), so it is admin. */
export const RPC_GITHUB_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:github.addIssueComment", "write", {
    reason: "Comments on a GitHub issue or pull request.",
    source: rpcSource("source-control/github/github-issue-methods.ts:61"),
  }),
  entry("rpc:github.addPRReviewComment", "write", {
    reason: "Comments on a line of a GitHub pull request's diff.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:117"),
  }),
  entry("rpc:github.addPRReviewCommentReply", "write", {
    reason: "Replies to a review comment on a GitHub pull request.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:133"),
  }),
  entry("rpc:github.countWorkItems", "read", {
    reason: "Counts a repository's GitHub issues and pull requests matching a query.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:73"),
  }),
  entry("rpc:github.createIssue", "write", {
    reason: "Creates a GitHub issue.",
    source: rpcSource("source-control/github/github-issue-methods.ts:33"),
  }),
  entry("rpc:github.issue", "read", {
    reason: "Shows a GitHub issue.",
    source: rpcSource("source-control/github/github-issue-methods.ts:25"),
  }),
  entry("rpc:github.listAssignableUsers", "read", {
    reason: "Lists the users a GitHub repository's issues can be assigned to.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:93"),
  }),
  entry("rpc:github.listBindableAccounts", "read", {
    reason:
      "Lists the GitHub accounts gh is signed in to that the repository can be bound to; no token.",
    source: rpcSource("source-control/github/github-account-binding-methods.ts:9"),
  }),
  entry("rpc:github.listIssues", "read", {
    reason: "Lists a GitHub repository's issues.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:66"),
  }),
  entry("rpc:github.listLabels", "read", {
    reason: "Lists a GitHub repository's labels.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:80"),
  }),
  entry("rpc:github.listWorkItems", "read", {
    reason:
      "Lists a GitHub repository's issues and pull requests; `noCache` only skips Orca's cache.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:52"),
  }),
  entry("rpc:github.markPRDraft", "write", {
    reason: "Turns a GitHub pull request back into a draft.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:83"),
  }),
  entry("rpc:github.markPRReadyForReview", "write", {
    reason: "Marks a draft GitHub pull request ready for review.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:75"),
  }),
  entry("rpc:github.mergePR", "destructive", {
    reason: "Merges a GitHub pull request into its base branch, which only a revert undoes.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:39"),
  }),
  entry("rpc:github.prCheckDetails", "read", {
    reason:
      "Shows one check run of a GitHub pull request; the `url` given is echoed back, never fetched.",
    source: rpcSource(
      "source-control/github/github-pull-request-methods.ts:50",
      "src/main/github/client/check/get-pr-check-details.ts:154",
    ),
  }),
  entry("rpc:github.prChecks", "read", {
    reason: "Lists a GitHub pull request's checks.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:38"),
  }),
  entry("rpc:github.prComments", "admin", {
    reason:
      "Lists a GitHub pull request's conversation and review comments with signed links to their private images.",
    source: rpcSource(
      "source-control/github/github-pull-request-methods.ts:80",
      "src/main/github/client/fetch/get-pr-comments.ts",
      "src/main/github/attachments/body-image-urls.ts:102",
    ),
  }),
  entry("rpc:github.prFileContents", "read", {
    reason: "Returns a file's old and new contents in a GitHub pull request, from GitHub.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:104"),
  }),
  entry("rpc:github.prForBranch", "write", {
    reason:
      "Finds the GitHub pull request for a branch and stores the answer in the persisted pull-request cache that the sidebar, the cleanup scan and bots trust. `linkedPRNumber`, `fallbackPRNumber` (with `acceptMergedFallbackPR`), `linkedPRUrl` and `currentHeadOid` let a caller choose that answer; a linked pull request URL's host must be one gh is signed in to.",
    source: rpcSource(
      "source-control/github/github-pull-request-methods.ts:16",
      "src/main/runtime/integrations/reviews/runtime-hosted-review-commands.ts:85-169",
      "src/main/github/pull-requests/refresh/host-pr-cache-recording.ts:30-61",
      "src/shared/sidebar-list/feed-facts/workspace-review-facts.ts:43-69",
      "src/main/github/client/pull-request-lookup-candidates.ts:45",
    ),
  }),
  entry("rpc:github.project.addIssueCommentBySlug", "write", {
    reason: "Comments on a GitHub issue named by owner and repository.",
    source: rpcSource("source-control/github/github-project-methods.ts:113"),
  }),
  entry("rpc:github.project.clearItemField", "write", {
    reason: "Clears a field of a GitHub project item.",
    source: rpcSource("source-control/github/github-project-methods.ts:85"),
  }),
  entry("rpc:github.project.deleteIssueCommentBySlug", "destructive", {
    reason: "Deletes a comment on a GitHub issue, which GitHub cannot restore.",
    source: rpcSource("source-control/github/github-project-methods.ts:127"),
  }),
  entry("rpc:github.project.listAccessible", "read", {
    reason: "Lists the GitHub projects the signed-in account can see.",
    source: rpcSource("source-control/github/github-project-methods.ts:22"),
  }),
  entry("rpc:github.project.listAssignableUsersBySlug", "read", {
    reason: "Lists the users a GitHub repository's issues can be assigned to.",
    source: rpcSource("source-control/github/github-project-methods.ts:36"),
  }),
  entry("rpc:github.project.listIssueTypesBySlug", "read", {
    reason: "Lists a GitHub repository's issue types.",
    source: rpcSource("source-control/github/github-project-methods.ts:43"),
  }),
  entry("rpc:github.project.listLabelsBySlug", "read", {
    reason: "Lists a GitHub repository's labels.",
    source: rpcSource("source-control/github/github-project-methods.ts:29"),
  }),
  entry("rpc:github.project.listViews", "read", {
    reason: "Lists a GitHub project's views.",
    source: rpcSource("source-control/github/github-project-methods.ts:57"),
  }),
  entry("rpc:github.project.resolveRef", "read", {
    reason: "Resolves a GitHub project link or reference to the project.",
    source: rpcSource("source-control/github/github-project-methods.ts:50"),
  }),
  entry("rpc:github.project.updateIssueBySlug", "write", {
    reason: "Changes a GitHub issue named by owner and repository.",
    source: rpcSource("source-control/github/github-project-methods.ts:92"),
  }),
  entry("rpc:github.project.updateIssueCommentBySlug", "write", {
    reason: "Replaces the body of a comment on a GitHub issue.",
    source: rpcSource("source-control/github/github-project-methods.ts:120"),
  }),
  entry("rpc:github.project.updateIssueTypeBySlug", "write", {
    reason: "Sets a GitHub issue's type.",
    source: rpcSource("source-control/github/github-project-methods.ts:106"),
  }),
  entry("rpc:github.project.updateItemField", "write", {
    reason: "Sets a field of a GitHub project item.",
    source: rpcSource("source-control/github/github-project-methods.ts:78"),
  }),
  entry("rpc:github.project.updatePullRequestBySlug", "write", {
    reason: "Changes a GitHub pull request named by owner and repository.",
    source: rpcSource("source-control/github/github-project-methods.ts:99"),
  }),
  entry("rpc:github.project.viewTable", "read", {
    reason: "Lists a GitHub project view's items as a table.",
    source: rpcSource("source-control/github/github-project-methods.ts:64"),
  }),
  entry("rpc:github.project.workItemDetailsBySlug", "admin", {
    reason:
      "Shows a GitHub issue or pull request with its comments and signed links to their private images.",
    source: rpcSource(
      "source-control/github/github-project-methods.ts:71",
      "src/main/github/project-view/work-item-details.ts:195",
      "src/main/github/attachments/body-image-urls.ts:102",
    ),
  }),
  entry("rpc:github.rateLimit", "read", {
    reason: "Shows the GitHub rate limit; `force` only skips Orca's cache.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:45"),
  }),
  entry("rpc:github.removePRReviewers", "write", {
    reason: "Removes reviewers from a GitHub pull request.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:104"),
  }),
  entry("rpc:github.repoIssueSource", "read", {
    reason:
      "Reports which GitHub repository a project's issues live in, by its issue source setting.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:34"),
  }),
  entry("rpc:github.repoSlug", "read", {
    reason: "Reports the repository's GitHub owner and name, from its remote.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:20"),
  }),
  entry("rpc:github.repoUpstream", "read", {
    reason: "Reports the repository's upstream GitHub repository, from its remotes.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:27"),
  }),
  entry("rpc:github.requestPRReviewers", "write", {
    reason: "Requests reviewers on a GitHub pull request.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:91"),
  }),
  entry("rpc:github.rerunPRChecks", "exec", {
    reason:
      "Runs a GitHub pull request's checks again, doing whatever those workflows do, a deploy included.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:68"),
  }),
  entry("rpc:github.resolveReviewThread", "write", {
    reason: "Resolves or reopens a review thread on a GitHub pull request.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:120"),
  }),
  entry("rpc:github.setPRAutoMerge", "destructive", {
    reason:
      "Turns auto-merge on or off for a GitHub pull request; on, GitHub merges it into its base branch once its checks pass.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:53"),
  }),
  entry("rpc:github.setPRCommentReaction", "write", {
    reason: "Adds or removes a reaction on a GitHub pull request comment.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:90"),
  }),
  entry("rpc:github.setPRFileViewed", "write", {
    reason: "Marks a file of a GitHub pull request viewed or not viewed.",
    source: rpcSource("source-control/github/github-pull-request-methods.ts:133"),
  }),
  entry("rpc:github.updateIssue", "write", {
    reason: "Changes a GitHub issue, including closing or reopening it.",
    source: rpcSource("source-control/github/github-issue-methods.ts:48"),
  }),
  entry("rpc:github.updatePR", "write", {
    reason: "Changes a GitHub pull request's details.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:26"),
  }),
  entry("rpc:github.updatePRState", "write", {
    reason: "Closes or reopens a GitHub pull request.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:67"),
  }),
  entry("rpc:github.updatePRTitle", "write", {
    reason: "Changes a GitHub pull request's title.",
    source: rpcSource("source-control/github/github-pull-request-update-methods.ts:18"),
  }),
  entry("rpc:github.uploadAttachment", "write", {
    reason: "Uploads a staged image to GitHub for a comment or description and returns its link.",
    source: rpcSource("source-control/github/github-issue-methods.ts:13"),
  }),
  entry("rpc:github.validateAccountBinding", "read", {
    reason:
      "Checks that a GitHub account gh is signed in to can be bound to the repository; no token.",
    source: rpcSource("source-control/github/github-account-binding-methods.ts:19"),
  }),
  entry("rpc:github.workItem", "read", {
    reason: "Shows a GitHub issue or pull request.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:106"),
  }),
  entry("rpc:github.workItemByOwnerRepo", "read", {
    reason: "Shows a GitHub issue or pull request named by owner and repository.",
    source: rpcSource("source-control/github/github-repo-work-item-methods.ts:114"),
  }),
  entry("rpc:github.workItemDetails", "admin", {
    reason:
      "Shows a GitHub issue or pull request with its comments and signed links to their private images.",
    source: rpcSource(
      "source-control/github/github-repo-work-item-methods.ts:132",
      "src/main/github/issues/issue-work-item-details.ts:161",
      "src/main/github/pull-requests/files/pull-request-file-data.ts:96",
      "src/main/github/attachments/body-image-urls.ts:102",
    ),
  }),
];
