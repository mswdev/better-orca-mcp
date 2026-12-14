import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Linear (`linear`). Calls go to Linear's fixed API with a saved workspace's stored key; `workspaceId` only picks a saved workspace. A read whose key Linear rejects drops that key on the host (`src/main/linear/issues/linear-issue-comments.ts:5`), which does not raise its class. A read that asks Linear for signed file links (`public-file-urls-expire-in`, an hour, `src/main/linear/accounts/linear-account-client.ts:44,88`) returns bearer links to private files, so it is admin. */
export const RPC_LINEAR_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:linear.addIssueComment", "write", {
    reason: "Comments on a Linear issue.",
    source: rpcSource("integrations/linear/linear.ts:125"),
  }),
  entry("rpc:linear.agentIssueList", "read", {
    reason: "Lists Linear issues by a filter; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:97"),
  }),
  entry("rpc:linear.agentProjectList", "read", {
    reason: "Lists Linear projects; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:104"),
  }),
  entry("rpc:linear.agentSearchIssues", "read", {
    reason: "Searches Linear issues; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:50"),
  }),
  entry("rpc:linear.agentTeamLabels", "read", {
    reason: "Lists a Linear team's labels; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:90"),
  }),
  entry("rpc:linear.agentTeamList", "read", {
    reason: "Lists Linear teams; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:69"),
  }),
  entry("rpc:linear.agentTeamMembers", "read", {
    reason: "Lists a Linear team's members; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:76"),
  }),
  entry("rpc:linear.agentTeamStates", "read", {
    reason: "Lists a Linear team's workflow states; changes nothing.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:83"),
  }),
  entry("rpc:linear.commentDelete", "destructive", {
    reason: "Deletes a Linear comment; Orca's CLI marks it destructive.",
    source: rpcSource(
      "integrations/linear/linear-agent-access.ts:177",
      "src/cli/specs/linear.ts:236",
    ),
  }),
  entry("rpc:linear.commentEdit", "write", {
    reason: "Replaces a Linear comment's body.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:170"),
  }),
  entry("rpc:linear.connect", "admin", {
    reason: "Saves a Linear API key on the host.",
    source: rpcSource("integrations/linear/linear.ts:30"),
  }),
  entry("rpc:linear.createIssue", "write", {
    reason: "Creates a Linear issue.",
    source: rpcSource("integrations/linear/linear.ts:88"),
  }),
  entry("rpc:linear.createProject", "write", {
    reason: "Creates a Linear project.",
    source: rpcSource("integrations/linear/linear-project-create.ts:5"),
  }),
  entry("rpc:linear.disconnect", "destructive", {
    reason: "Disconnects a Linear workspace and deletes its stored key, which Orca cannot recover.",
    source: rpcSource("integrations/linear/linear.ts:40"),
  }),
  entry("rpc:linear.getCustomView", "read", {
    reason: "Shows a Linear custom view; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:186"),
  }),
  entry("rpc:linear.getIssue", "admin", {
    reason:
      "Hands out credentials: reads the issue with a client that asks Linear for public file addresses that work for an hour without Linear's sign-in, and returns them in the description and its media list. It can return to read only with proof, from a real answer, that the server's redactor removes the address's signature.",
    source: rpcSource(
      "integrations/linear/linear.ts:109",
      "src/main/linear/accounts/linear-account-client.ts:44,88-98",
      "src/main/linear/issues/linear-issue-lookups.ts:74",
      "src/main/linear/issues/linear-description-images.ts:34",
    ),
  }),
  entry("rpc:linear.getProject", "read", {
    reason: "Shows a Linear project; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:157"),
  }),
  entry("rpc:linear.issueAddComment", "write", {
    reason:
      "Comments on a Linear issue, or replies to a comment. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's. `callerSessionId` can name any chat to credit the comment to.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:140"),
  }),
  entry("rpc:linear.issueAttachLink", "write", {
    reason:
      "Attaches a link to a Linear issue. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:184"),
  }),
  entry("rpc:linear.issueComments", "admin", {
    reason:
      "Hands out credentials: reads the issue's comments with a client that asks Linear for public file addresses that work for an hour without Linear's sign-in, and returns them in the comments. It can return to read only with proof, from a real answer, that the server's redactor removes the address's signature.",
    source: rpcSource(
      "integrations/linear/linear.ts:133",
      "src/main/linear/accounts/linear-account-client.ts:44,88-98",
      "src/main/linear/issues/linear-issue-comments.ts:265",
    ),
  }),
  entry("rpc:linear.issueContext", "admin", {
    reason:
      "Hands out credentials: reads the issue's context with a client that asks Linear for public file addresses that work for an hour without Linear's sign-in, and returns them in the description and its media list, and in comments and sub-issues when asked for; for the current issue it may also fill in the worktree's link record. It can return to read only with proof, from a real answer, that the server's redactor removes the address's signature. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource(
      "integrations/linear/linear-agent-access.ts:62",
      "src/main/linear/accounts/linear-account-client.ts:44,88-98",
      "src/main/linear/issues/context/issue-context-resolution.ts:196-215",
      "src/main/linear/issues/context/read-issue-context.ts:109-137",
      "src/main/linear/issues/context/issue-context-sections.ts:131",
      "src/main/linear/issues/context/issue-context-children.ts:50",
      "src/main/linear/issues/linear-description-images.ts:34",
    ),
  }),
  entry("rpc:linear.issueCreate", "write", {
    reason:
      "Creates a Linear issue. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:195"),
  }),
  entry("rpc:linear.issueRelationWrite", "destructive", {
    reason:
      "Adds or removes a relation between Linear issues; Orca's CLI marks removal destructive. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource(
      "integrations/linear/linear-agent-access.ts:133",
      "src/cli/specs/linear-mcp.ts:97",
    ),
  }),
  entry("rpc:linear.issueSetState", "write", {
    reason:
      "Moves a Linear issue to another workflow state. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:119"),
  }),
  entry("rpc:linear.issueUpdateTask", "write", {
    reason:
      "Changes a Linear issue's assignee, priority, estimate, due date or labels. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:126"),
  }),
  entry("rpc:linear.listCustomViewIssues", "read", {
    reason: "Lists a Linear custom view's issues; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:199"),
  }),
  entry("rpc:linear.listCustomViewProjects", "read", {
    reason: "Lists a Linear custom view's projects; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:212"),
  }),
  entry("rpc:linear.listCustomViews", "read", {
    reason: "Lists Linear custom views; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:178"),
  }),
  entry("rpc:linear.listIssues", "read", {
    reason: "Lists Linear issues by a filter; changes nothing.",
    source: rpcSource("integrations/linear/linear-issue-list-method.ts:9"),
  }),
  entry("rpc:linear.listProjectIssues", "read", {
    reason: "Lists a Linear project's issues; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:165"),
  }),
  entry("rpc:linear.listProjects", "read", {
    reason: "Lists Linear projects; `force` only skips Orca's cache.",
    source: rpcSource("integrations/linear/linear.ts:148"),
  }),
  entry("rpc:linear.listTeams", "read", {
    reason: "Lists Linear teams; changes nothing.",
    source: rpcSource("integrations/linear/linear.ts:141"),
  }),
  entry("rpc:linear.mcpListIssues", "read", {
    reason: "Lists Linear issues by attribute filters; changes nothing.",
    source: rpcSource("integrations/linear/linear-issue-list-method.ts:24"),
  }),
  entry("rpc:linear.resolveCurrentIssue", "write", {
    reason:
      "Finds the Linear issue linked to the caller's worktree, matched by terminal or by path against Orca's worktrees; it may store the link's workspace on the worktree. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource(
      "integrations/linear/linear-agent-access.ts:112",
      "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:274",
    ),
  }),
  entry("rpc:linear.saveIssue", "write", {
    reason:
      "Creates or updates a Linear issue. `terminalHandle` and `worktreeId` can name any terminal and worktree, so the current issue can be any worktree's.",
    source: rpcSource("integrations/linear/linear-agent-access.ts:42"),
  }),
  entry("rpc:linear.searchIssues", "read", {
    reason: "Searches Linear issues; changes nothing.",
    source: rpcSource("integrations/linear/linear.ts:78"),
  }),
  entry("rpc:linear.selectWorkspace", "admin", {
    reason: "Chooses which saved Linear workspace Orca uses by default.",
    source: rpcSource("integrations/linear/linear.ts:50"),
  }),
  entry("rpc:linear.status", "read", {
    reason: "Shows whether Linear is connected, its workspaces and viewer; no key.",
    source: rpcSource(
      "integrations/linear/linear.ts:60",
      "src/shared/linear/workspace-types.ts:34",
    ),
  }),
  entry("rpc:linear.teamLabels", "read", {
    reason: "Lists a Linear team's labels; changes nothing.",
    source: rpcSource("integrations/linear/linear.ts:233"),
  }),
  entry("rpc:linear.teamMembers", "read", {
    reason: "Lists a Linear team's members; changes nothing.",
    source: rpcSource("integrations/linear/linear.ts:241"),
  }),
  entry("rpc:linear.teamStates", "read", {
    reason: "Lists a Linear team's workflow states; changes nothing.",
    source: rpcSource("integrations/linear/linear.ts:225"),
  }),
  entry("rpc:linear.testConnection", "admin", {
    reason:
      "Tests a Linear workspace's key, replacing the stored key on success and dropping one Linear refuses.",
    source: rpcSource("integrations/linear/linear.ts:67"),
  }),
  entry("rpc:linear.updateIssue", "write", {
    reason: "Changes a Linear issue's fields.",
    source: rpcSource("integrations/linear/linear.ts:117"),
  }),
];
