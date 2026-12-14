import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Jira (`jira`). Reads use a saved site's stored token; `siteId` only picks a saved site, never an endpoint. A read whose token Jira rejects with 401 deletes that dead token on the host (`src/main/jira/client.ts:223`), which does not raise its class. */
export const RPC_JIRA_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:jira.addIssueComment", "write", {
    reason: "Adds a comment to a Jira issue.",
    source: rpcSource("integrations/jira/jira.ts:201"),
  }),
  entry("rpc:jira.attachmentImage", "read", {
    reason:
      "Streams a Jira attachment image the runtime granted when it read the issue; subscribing fetches that image with the site's token and changes nothing.",
    source: rpcSource(
      "integrations/jira/jira-attachment-image.ts:10",
      "src/shared/jira/jira-attachment-image.ts:9",
    ),
  }),
  entry("rpc:jira.cancelGenerateIssueSummary", "write", {
    reason: "Cancels the caller's own issue-summary generation.",
    source: rpcSource("integrations/jira/jira.ts:68"),
  }),
  entry("rpc:jira.connect", "admin", {
    reason: "Connects a Jira site and stores its API token on the host.",
    source: rpcSource("integrations/jira/jira.ts:75"),
  }),
  entry("rpc:jira.createIssue", "write", {
    reason: "Creates a Jira issue.",
    source: rpcSource("integrations/jira/jira.ts:179"),
  }),
  entry("rpc:jira.disconnect", "destructive", {
    reason: "Disconnects a Jira site and deletes its stored token, which Orca cannot recover.",
    source: rpcSource("integrations/jira/jira.ts:89"),
  }),
  entry("rpc:jira.generateIssueSummary", "exec", {
    reason: "Runs the configured commit-message agent on the host to draft an issue summary.",
    source: rpcSource(
      "integrations/jira/jira.ts:61",
      "src/main/text-generation/requests/jira-issue-summary-requests.ts:105",
    ),
  }),
  entry("rpc:jira.getIssue", "read", {
    reason:
      "Reads a Jira issue; images come back inline as data URLs or as grants, never as signed URLs.",
    source: rpcSource("integrations/jira/jira.ts:145", "src/main/jira/attachments/images.ts:126"),
  }),
  entry("rpc:jira.getIssueStream", "read", {
    reason: "Streams a Jira issue as it loads; subscribing fetches it once and changes nothing.",
    source: rpcSource("integrations/jira/jira.ts:163"),
  }),
  entry("rpc:jira.getProjectStatusOrder", "read", {
    reason: "Reads a Jira project's status order.",
    source: rpcSource("integrations/jira/jira.ts:290"),
  }),
  entry("rpc:jira.issueComments", "read", {
    reason: "Reads a Jira issue's comments.",
    source: rpcSource("integrations/jira/jira.ts:208"),
  }),
  entry("rpc:jira.issueCommentsStream", "read", {
    reason:
      "Streams a Jira issue's comments as they load; subscribing fetches them once and changes nothing.",
    source: rpcSource("integrations/jira/jira.ts:215"),
  }),
  entry("rpc:jira.listAssignableUsers", "read", {
    reason: "Lists the users an issue can be assigned to.",
    source: rpcSource("integrations/jira/jira.ts:270"),
  }),
  entry("rpc:jira.listCreateFields", "read", {
    reason: "Lists the fields for creating an issue of a type.",
    source: rpcSource("integrations/jira/jira.ts:251"),
  }),
  entry("rpc:jira.listFavouriteFilters", "read", {
    reason: "Lists the account's favourite Jira filters.",
    source: rpcSource("integrations/jira/jira.ts:231"),
  }),
  entry("rpc:jira.listIssueTypes", "read", {
    reason: "Lists a Jira project's issue types.",
    source: rpcSource("integrations/jira/jira.ts:244"),
  }),
  entry("rpc:jira.listIssues", "read", {
    reason: "Lists Jira issues by filter.",
    source: rpcSource("integrations/jira/jira.ts:132"),
  }),
  entry("rpc:jira.listPriorities", "read", {
    reason: "Lists Jira priorities.",
    source: rpcSource("integrations/jira/jira.ts:263"),
  }),
  entry("rpc:jira.listProjects", "read", {
    reason: "Lists Jira projects.",
    source: rpcSource("integrations/jira/jira.ts:238"),
  }),
  entry("rpc:jira.listTransitions", "read", {
    reason: "Lists an issue's workflow transitions.",
    source: rpcSource("integrations/jira/jira.ts:283"),
  }),
  entry("rpc:jira.lookupIssueSummary", "read", {
    reason: "Reads a Jira issue's key fields from a saved site.",
    source: rpcSource("integrations/jira/jira.ts:152"),
  }),
  entry("rpc:jira.readStatus", "read", {
    reason:
      "Reads the saved Jira sites and account names from the host; no token, no network call.",
    source: rpcSource("integrations/jira/jira.ts:113", "src/main/jira/client.ts:74"),
  }),
  entry("rpc:jira.searchIssues", "read", {
    reason: "Searches Jira issues with JQL.",
    source: rpcSource("integrations/jira/jira.ts:125"),
  }),
  entry("rpc:jira.searchUsers", "read", {
    reason: "Searches Jira users.",
    source: rpcSource("integrations/jira/jira.ts:277"),
  }),
  entry("rpc:jira.selectSite", "admin", {
    reason: "Chooses which saved Jira site Orca uses by default.",
    source: rpcSource("integrations/jira/jira.ts:98"),
  }),
  entry("rpc:jira.status", "read", {
    reason:
      "Reads the saved Jira sites and account names from the host; no token, no network call.",
    source: rpcSource("integrations/jira/jira.ts:107", "src/main/jira/client.ts:74"),
  }),
  entry("rpc:jira.testConnection", "read", {
    reason: "Asks a saved Jira site who its token belongs to.",
    source: rpcSource("integrations/jira/jira.ts:119"),
  }),
  entry("rpc:jira.updateIssue", "write", {
    reason: "Changes a Jira issue's fields, status, assignee, labels or priority.",
    source: rpcSource("integrations/jira/jira.ts:194"),
  }),
];
