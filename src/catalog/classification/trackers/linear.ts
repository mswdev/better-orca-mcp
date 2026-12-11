import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--workspace` on a Linear read: which connected Linear workspace is read. */
const WORKSPACE_REASON =
  "Chooses which connected Linear workspace is read (src/cli/linear/linear.ts:99,108; src/cli/linear/linear-request-builders.ts:128).";

/** `--limit` on a Linear read. */
const LIMIT_REASON = "How many results to return (src/cli/linear/linear.ts:95,139,149).";

/** `--team` on a Linear read: the team to read. */
const TEAM_REASON =
  "The team to read, by key, name or id (src/cli/linear/linear.ts:117,124,131,153).";

/** Which `linear issue` calls only read: which issue and which sections. */
const LINEAR_ISSUE_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "activity",
      reason:
        "Adds the issue's activity (src/cli/linear/linear-request-builders.ts:116; src/main/linear/issues/context/issue-context-sections.ts:56-58).",
    },
    {
      name: "attachments",
      reason:
        "Adds the issue's attachment list; nothing is downloaded (src/cli/linear/linear-request-builders.ts:114; src/main/linear/issues/context/issue-context-sections.ts:50-52).",
    },
    {
      name: "children",
      reason: "Adds the issue's sub-issues (src/cli/linear/linear-request-builders.ts:113).",
    },
    {
      name: "comments",
      reason: "Adds the issue's comments (src/cli/linear/linear-request-builders.ts:112).",
    },
    {
      name: "current",
      reason:
        "Reads the issue linked to the current workspace instead of a named one (src/cli/linear/linear-request-builders.ts:138,168-180; src/main/linear/issues/context/read-issue-context.ts:60).",
    },
    {
      name: "depth",
      reason:
        "How deep to read sub-issues, capped by the CLI (src/cli/linear/linear-request-builders.ts:118-127).",
    },
    { name: "id", reason: "The issue to read (src/cli/linear/linear-request-builders.ts:135)." },
    {
      name: "relations",
      reason: "Adds the issue's relations (src/cli/linear/linear-request-builders.ts:115).",
    },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [
    {
      name: "full",
      reason:
        "Adds every section (src/cli/linear/linear-request-builders.ts:110-117); the backend reserves --full and refuses it from callers.",
    },
  ],
  otherwise: "write",
};

/** Which `linear list` calls only read: a filter, a team, a page size and a workspace. */
const LINEAR_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "filter",
      reason:
        "Which issues to list, assigned by default (src/cli/linear/linear-request-builders.ts:46-49).",
    },
    { name: "limit", reason: LIMIT_REASON },
    { name: "team", reason: TEAM_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** A filter of `linear list-issues`: each only narrows the listing. */
const LIST_ISSUES_FILTER_REASON =
  "Narrows the issues listed through Linear's list_issues (src/cli/linear/linear-list-issues.ts:15-39; src/main/runtime/rpc/methods/integrations/linear/linear-issue-list-method.ts:9-24).";

/** Which `linear list-issues` calls only read: filters, order and paging. */
const LINEAR_LIST_ISSUES_RULE: ArgumentRule = {
  plainFlags: [
    { name: "assignee", reason: LIST_ISSUES_FILTER_REASON },
    { name: "created-at", reason: LIST_ISSUES_FILTER_REASON },
    {
      name: "cursor",
      reason: "Continues from an earlier page's cursor (src/cli/linear/linear-list-issues.ts:27).",
    },
    { name: "cycle", reason: LIST_ISSUES_FILTER_REASON },
    { name: "delegate", reason: LIST_ISSUES_FILTER_REASON },
    { name: "include-archived", reason: LIST_ISSUES_FILTER_REASON },
    { name: "label", reason: LIST_ISSUES_FILTER_REASON },
    {
      name: "limit",
      reason: "How many issues per page (src/cli/linear/linear-list-issues.ts:24).",
    },
    {
      name: "order-by",
      reason: "The listing order, checked by the CLI (src/cli/linear/linear-list-issues.ts:47-48).",
    },
    { name: "parent-id", reason: LIST_ISSUES_FILTER_REASON },
    { name: "priority", reason: LIST_ISSUES_FILTER_REASON },
    { name: "project", reason: LIST_ISSUES_FILTER_REASON },
    { name: "query", reason: LIST_ISSUES_FILTER_REASON },
    { name: "release", reason: LIST_ISSUES_FILTER_REASON },
    { name: "state", reason: LIST_ISSUES_FILTER_REASON },
    { name: "team", reason: LIST_ISSUES_FILTER_REASON },
    { name: "updated-at", reason: LIST_ISSUES_FILTER_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `linear project list` calls only read: a name filter, a page size and a workspace. */
const LINEAR_PROJECT_LIST_RULE: ArgumentRule = {
  plainFlags: [
    { name: "limit", reason: LIMIT_REASON },
    { name: "query", reason: "Filters projects by name (src/cli/linear/linear.ts:138)." },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `linear search` calls only read: a query, a page size and a workspace. */
const LINEAR_SEARCH_RULE: ArgumentRule = {
  plainFlags: [
    { name: "limit", reason: LIMIT_REASON },
    { name: "query", reason: "The text to search issues for (src/cli/linear/linear.ts:97)." },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which Linear reads of one team only read: which team and workspace. */
const LINEAR_TEAM_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "team", reason: TEAM_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `linear team list` calls only read: which workspace. */
const LINEAR_TEAM_LIST_RULE: ArgumentRule = {
  plainFlags: [{ name: "workspace", reason: WORKSPACE_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** `--id` on a Linear view read: the saved view read. */
const VIEW_ID_REASON =
  "The saved view to read, by id or URL (src/cli/linear/linear-view-target.ts:84-90).";

/** `--limit` on a Linear view read. */
const VIEW_LIMIT_REASON = "How many results to return (src/cli/linear/linear-views.ts:39,100,141).";

/** `--model` on a Linear view read. */
const VIEW_MODEL_REASON =
  "issue, project or all, checked by the CLI (src/cli/linear/linear-views.ts:182-197).";

/** Which Linear view reads of one view's items only read: which view, a page size and workspace. */
const LINEAR_VIEW_ITEMS_RULE: ArgumentRule = {
  plainFlags: [
    { name: "id", reason: VIEW_ID_REASON },
    { name: "limit", reason: VIEW_LIMIT_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `linear view list` calls only read: a model, a page size and a workspace. */
const LINEAR_VIEW_LIST_RULE: ArgumentRule = {
  plainFlags: [
    { name: "limit", reason: VIEW_LIMIT_REASON },
    { name: "model", reason: VIEW_MODEL_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `linear view show` calls only read: which view, its model and workspace. */
const LINEAR_VIEW_SHOW_RULE: ArgumentRule = {
  plainFlags: [
    { name: "id", reason: VIEW_ID_REASON },
    { name: "model", reason: VIEW_MODEL_REASON },
    { name: "workspace", reason: WORKSPACE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca linear`, one row per command path and alias. */
export const LINEAR_ROWS: readonly ClassificationEntry[] = [
  entry("cli:linear assignee clear", "write", {
    reason: "Unassigns a Linear issue (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:124; src/cli/linear/linear.ts",
  }),
  entry("cli:linear assignee set", "write", {
    reason: "Assigns a Linear issue (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:115; src/cli/linear/linear.ts",
  }),
  entry("cli:linear attach", "write", {
    reason: "Attaches a link to a Linear issue (linear.issueAttachLink).",
    source: "src/cli/specs/linear.ts:248; src/cli/linear/linear.ts",
  }),
  entry("cli:linear comment add", "write", {
    reason: "Comments on a Linear issue (linear.issueAddComment).",
    source: "src/cli/specs/linear.ts:197; src/cli/linear/linear.ts",
  }),
  entry("cli:linear comment delete", "destructive", {
    reason: "Deletes a Linear comment; Orca marks it destructive (linear.commentDelete).",
    source: "src/cli/specs/linear.ts:235; src/cli/linear/linear.ts",
  }),
  entry("cli:linear comment edit", "write", {
    reason: "Replaces a Linear comment's body (linear.commentEdit).",
    source: "src/cli/specs/linear.ts:219; src/cli/linear/linear.ts",
  }),
  entry("cli:linear comment rm", "destructive", {
    reason: "Alias of linear comment delete.",
    source:
      "src/cli/specs/linear.ts:235; src/cli/linear/linear.ts (alias of linear comment delete)",
  }),
  entry("cli:linear connect", "admin", {
    reason: "Saves a Linear API key on the host (linear.connect, accounts-admin).",
    source: "src/cli/specs/linear.ts:8; src/cli/linear/linear.ts",
  }),
  entry("cli:linear create", "write", {
    reason: "Creates a Linear issue (linear.issueCreate).",
    source: "src/cli/specs/linear.ts:260; src/cli/linear/linear.ts",
  }),
  entry("cli:linear due-date clear", "write", {
    reason: "Clears a due date (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:174; src/cli/linear/linear.ts",
  }),
  entry("cli:linear due-date set", "write", {
    reason: "Sets a due date (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:165; src/cli/linear/linear.ts",
  }),
  entry("cli:linear estimate clear", "write", {
    reason: "Clears an estimate (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:157; src/cli/linear/linear.ts",
  }),
  entry("cli:linear estimate set", "write", {
    reason: "Sets an estimate (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:149; src/cli/linear/linear.ts",
  }),
  entry("cli:linear issue", "read", {
    reason: "Reads a Linear issue's context (linear.issueContext).",
    source: "src/cli/specs/linear.ts:23; src/cli/linear/linear.ts",
    argumentRule: LINEAR_ISSUE_RULE,
  }),
  entry("cli:linear label add", "write", {
    reason: "Adds labels (linear.issueUpdateTask).",
    source: "?; src/cli/linear/linear.ts; src/cli/specs/linear.ts:188",
  }),
  entry("cli:linear label remove", "write", {
    reason: "Removes labels; they can be added again (linear.issueUpdateTask).",
    source: "?; src/cli/linear/linear.ts; src/cli/specs/linear.ts:188",
  }),
  entry("cli:linear label set", "write", {
    reason: "Replaces labels (linear.issueUpdateTask).",
    source: "?; src/cli/linear/linear.ts; src/cli/specs/linear.ts:188",
  }),
  entry("cli:linear list", "read", {
    reason: "Lists Linear issues (linear.agentIssueList).",
    source: "src/cli/specs/linear.ts:96; src/cli/linear/linear.ts",
    argumentRule: LINEAR_LIST_RULE,
  }),
  entry("cli:linear list-issues", "read", {
    reason: "Lists Linear issues with filters (linear.mcpListIssues).",
    source: "src/cli/specs/linear-mcp.ts:44; src/cli/linear/linear.ts",
    argumentRule: LINEAR_LIST_ISSUES_RULE,
  }),
  entry("cli:linear priority clear", "write", {
    reason: "Clears a priority (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:141; src/cli/linear/linear.ts",
  }),
  entry("cli:linear priority set", "write", {
    reason: "Sets a priority (linear.issueUpdateTask).",
    source: "src/cli/specs/linear.ts:132; src/cli/linear/linear.ts",
  }),
  entry("cli:linear project list", "read", {
    reason: "Lists Linear projects (linear.agentProjectList).",
    source: "src/cli/specs/linear.ts:85; src/cli/linear/linear.ts",
    argumentRule: LINEAR_PROJECT_LIST_RULE,
  }),
  entry("cli:linear relation add", "write", {
    reason: "Adds an issue relation (linear.issueRelationWrite).",
    source: "src/cli/specs/linear-mcp.ts:84; src/cli/linear/linear.ts",
  }),
  entry("cli:linear relation remove", "destructive", {
    reason: "Removes an issue relation; Orca marks it destructive (linear.issueRelationWrite).",
    source: "src/cli/specs/linear-mcp.ts:96; src/cli/linear/linear.ts",
  }),
  entry("cli:linear relation rm", "destructive", {
    reason: "Alias of linear relation remove.",
    source:
      "src/cli/specs/linear-mcp.ts:96; src/cli/linear/linear.ts (alias of linear relation remove)",
  }),
  entry("cli:linear save-issue", "write", {
    reason: "Creates or updates a Linear issue (linear.saveIssue).",
    source: "src/cli/specs/linear-mcp.ts:6; src/cli/linear/linear.ts",
  }),
  entry("cli:linear search", "read", {
    reason: "Searches Linear (linear.agentSearchIssues).",
    source: "src/cli/specs/linear.ts:49; src/cli/linear/linear.ts",
    argumentRule: LINEAR_SEARCH_RULE,
  }),
  entry("cli:linear status set", "write", {
    reason: "Sets an issue's state (linear.issueSetState).",
    source: "src/cli/specs/linear.ts:104; src/cli/linear/linear.ts",
  }),
  entry("cli:linear team labels", "read", {
    reason: "Lists a team's labels (linear.agentTeamLabels).",
    source: "src/cli/specs/linear.ts:78; src/cli/linear/linear.ts",
    argumentRule: LINEAR_TEAM_READ_RULE,
  }),
  entry("cli:linear team list", "read", {
    reason: "Lists Linear teams (linear.agentTeamList).",
    source: "src/cli/specs/linear.ts:57; src/cli/linear/linear.ts",
    argumentRule: LINEAR_TEAM_LIST_RULE,
  }),
  entry("cli:linear team members", "read", {
    reason: "Lists a team's members (linear.agentTeamMembers).",
    source: "src/cli/specs/linear.ts:64; src/cli/linear/linear.ts",
    argumentRule: LINEAR_TEAM_READ_RULE,
  }),
  entry("cli:linear team states", "read", {
    reason: "Lists a team's workflow states (linear.agentTeamStates).",
    source: "src/cli/specs/linear.ts:71; src/cli/linear/linear.ts",
    argumentRule: LINEAR_TEAM_READ_RULE,
  }),
  entry("cli:linear view issues", "read", {
    reason: "Lists a view's issues (linear.listCustomViewIssues).",
    source: "src/cli/specs/linear-mcp.ts:138; src/cli/linear/linear.ts",
    argumentRule: LINEAR_VIEW_ITEMS_RULE,
  }),
  entry("cli:linear view list", "read", {
    reason: "Lists custom views (linear.listCustomViews).",
    source: "src/cli/specs/linear-mcp.ts:107; src/cli/linear/linear.ts",
    argumentRule: LINEAR_VIEW_LIST_RULE,
  }),
  entry("cli:linear view projects", "read", {
    reason: "Lists a view's projects (linear.listCustomViewProjects).",
    source: "src/cli/specs/linear-mcp.ts:153; src/cli/linear/linear.ts",
    argumentRule: LINEAR_VIEW_ITEMS_RULE,
  }),
  entry("cli:linear view show", "read", {
    reason: "Shows a custom view (linear.getCustomView).",
    source: "src/cli/specs/linear-mcp.ts:123; src/cli/linear/linear.ts",
    argumentRule: LINEAR_VIEW_SHOW_RULE,
  }),
];
