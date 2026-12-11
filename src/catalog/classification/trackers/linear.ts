import { type ClassificationEntry, entry } from "../../classification-row.js";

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
  }),
  entry("cli:linear list-issues", "read", {
    reason: "Lists Linear issues with filters (linear.mcpListIssues).",
    source: "src/cli/specs/linear-mcp.ts:44; src/cli/linear/linear.ts",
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
  }),
  entry("cli:linear status set", "write", {
    reason: "Sets an issue's state (linear.issueSetState).",
    source: "src/cli/specs/linear.ts:104; src/cli/linear/linear.ts",
  }),
  entry("cli:linear team labels", "read", {
    reason: "Lists a team's labels (linear.agentTeamLabels).",
    source: "src/cli/specs/linear.ts:78; src/cli/linear/linear.ts",
  }),
  entry("cli:linear team list", "read", {
    reason: "Lists Linear teams (linear.agentTeamList).",
    source: "src/cli/specs/linear.ts:57; src/cli/linear/linear.ts",
  }),
  entry("cli:linear team members", "read", {
    reason: "Lists a team's members (linear.agentTeamMembers).",
    source: "src/cli/specs/linear.ts:64; src/cli/linear/linear.ts",
  }),
  entry("cli:linear team states", "read", {
    reason: "Lists a team's workflow states (linear.agentTeamStates).",
    source: "src/cli/specs/linear.ts:71; src/cli/linear/linear.ts",
  }),
  entry("cli:linear view issues", "read", {
    reason: "Lists a view's issues (linear.listCustomViewIssues).",
    source: "src/cli/specs/linear-mcp.ts:138; src/cli/linear/linear.ts",
  }),
  entry("cli:linear view list", "read", {
    reason: "Lists custom views (linear.listCustomViews).",
    source: "src/cli/specs/linear-mcp.ts:107; src/cli/linear/linear.ts",
  }),
  entry("cli:linear view projects", "read", {
    reason: "Lists a view's projects (linear.listCustomViewProjects).",
    source: "src/cli/specs/linear-mcp.ts:153; src/cli/linear/linear.ts",
  }),
  entry("cli:linear view show", "read", {
    reason: "Shows a custom view (linear.getCustomView).",
    source: "src/cli/specs/linear-mcp.ts:123; src/cli/linear/linear.ts",
  }),
];
