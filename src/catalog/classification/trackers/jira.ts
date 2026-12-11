import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca jira`, one row per command path and alias. */
export const JIRA_ROWS: readonly ClassificationEntry[] = [
  entry("cli:jira assignee clear", "write", {
    reason: "Unassigns a Jira issue (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:134; src/cli/jira/jira.ts",
  }),
  entry("cli:jira assignee list", "read", {
    reason: "Lists assignable users (jira.listAssignableUsers).",
    source: "src/cli/specs/jira.ts:118; src/cli/jira/jira.ts",
  }),
  entry("cli:jira assignee set", "write", {
    reason: "Assigns a Jira issue (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:126; src/cli/jira/jira.ts",
  }),
  entry("cli:jira comment add", "write", {
    reason: "Comments on a Jira issue (jira.addIssueComment).",
    source: "src/cli/specs/jira.ts:89; src/cli/jira/jira.ts",
  }),
  entry("cli:jira comment list", "read", {
    reason: "Lists an issue's comments (jira.issueComments).",
    source: "src/cli/specs/jira.ts:81; src/cli/jira/jira.ts",
  }),
  entry("cli:jira connection", "read", {
    reason: "Lists saved Jira site connections (jira.status).",
    source: "src/cli/specs/jira.ts:8; src/cli/jira/jira.ts",
  }),
  entry("cli:jira create", "write", {
    reason: "Creates a Jira issue (jira.createIssue).",
    source: "src/cli/specs/jira.ts:42; src/cli/jira/jira.ts",
  }),
  entry("cli:jira issue", "read", {
    reason: "Reads a Jira issue (jira.getIssue).",
    source: "src/cli/specs/jira.ts:15; src/cli/jira/jira.ts",
  }),
  entry("cli:jira label add", "write", {
    reason: "Adds labels to a Jira issue (jira.updateIssue).",
    source: "?; src/cli/jira/jira.ts; src/cli/specs/jira.ts:174",
  }),
  entry("cli:jira label rm", "write", {
    reason: "Removes labels from a Jira issue; they can be added again (jira.updateIssue).",
    source: "?; src/cli/jira/jira.ts; src/cli/specs/jira.ts:174",
  }),
  entry("cli:jira label set", "write", {
    reason: "Replaces a Jira issue's labels (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:165; src/cli/jira/jira.ts",
  }),
  entry("cli:jira list", "read", {
    reason: "Lists Jira issues (jira.listIssues).",
    source: "src/cli/specs/jira.ts:23; src/cli/jira/jira.ts",
  }),
  entry("cli:jira priority clear", "write", {
    reason: "Clears a Jira issue's priority (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:157; src/cli/jira/jira.ts",
  }),
  entry("cli:jira priority list", "read", {
    reason: "Lists priorities (jira.listPriorities).",
    source: "src/cli/specs/jira.ts:142; src/cli/jira/jira.ts",
  }),
  entry("cli:jira priority set", "write", {
    reason: "Sets a Jira issue's priority (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:149; src/cli/jira/jira.ts",
  }),
  entry("cli:jira project fields", "read", {
    reason: "Lists an issue type's create fields (jira.listCreateFields).",
    source: "src/cli/specs/jira.ts:74; src/cli/jira/jira.ts",
  }),
  entry("cli:jira project list", "read", {
    reason: "Lists projects (jira.listProjects).",
    source: "src/cli/specs/jira.ts:60; src/cli/jira/jira.ts",
  }),
  entry("cli:jira project types", "read", {
    reason: "Lists a project's issue types (jira.listIssueTypes).",
    source: "src/cli/specs/jira.ts:67; src/cli/jira/jira.ts",
  }),
  entry("cli:jira search", "read", {
    reason: "Searches Jira with JQL (jira.searchIssues).",
    source: "src/cli/specs/jira.ts:31; src/cli/jira/jira.ts",
  }),
  entry("cli:jira status list", "read", {
    reason: "Lists an issue's transitions (jira.listTransitions).",
    source: "src/cli/specs/jira.ts:98; src/cli/jira/jira.ts",
  }),
  entry("cli:jira status set", "write", {
    reason: "Transitions a Jira issue (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:106; src/cli/jira/jira.ts",
  }),
];
