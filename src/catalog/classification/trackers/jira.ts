import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--site` on a Jira read: which saved Jira site is read. */
const SITE_REASON =
  "Chooses which saved Jira site is read, resolved from the saved connections (src/cli/jira/jira-target.ts:30-51).";

/** `--key` on a Jira read: the issue read. */
const KEY_REASON =
  "The issue key or browse URL to read, checked by the CLI (src/cli/jira/jira.ts:35-37; src/cli/jira/jira-target.ts:26-29).";

/** Which Jira reads of one issue only read: which issue and which site. */
const JIRA_ISSUE_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "key", reason: KEY_REASON },
    { name: "site", reason: SITE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which Jira reads of a whole site only read: which site. */
const JIRA_SITE_READ_RULE: ArgumentRule = {
  plainFlags: [{ name: "site", reason: SITE_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `jira assignee list` calls only read: which issue, a name filter and which site. */
const JIRA_ASSIGNEE_LIST_RULE: ArgumentRule = {
  plainFlags: [
    { name: "key", reason: KEY_REASON },
    {
      name: "query",
      reason: "Filters the assignable users by name (src/cli/jira/jira.ts:178-185).",
    },
    { name: "site", reason: SITE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** `jira connection` takes no flags of its own; any flag a later Orca adds is not trusted. */
const JIRA_CONNECTION_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `jira list` calls only read: a filter, a page size and which site. */
const JIRA_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "filter",
      reason: "assigned, reported, all or done, checked by the CLI (src/cli/jira/jira.ts:39-53).",
    },
    { name: "limit", reason: "How many issues to list (src/cli/jira/jira.ts:95)." },
    { name: "site", reason: SITE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `jira project fields` calls only read: which project, issue type and site. */
const JIRA_PROJECT_FIELDS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "project",
      reason: "The project whose create fields are listed (src/cli/jira/jira.ts:139).",
    },
    { name: "site", reason: SITE_REASON },
    {
      name: "type",
      reason: "The issue type whose create fields are listed (src/cli/jira/jira.ts:140).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `jira project types` calls only read: which project and site. */
const JIRA_PROJECT_TYPES_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "project",
      reason: "The project whose issue types are listed (src/cli/jira/jira.ts:129).",
    },
    { name: "site", reason: SITE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `jira search` calls only read: a JQL query, a page size and which site. */
const JIRA_SEARCH_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "jql",
      reason: "The JQL query; JQL only selects issues (src/cli/jira/jira.ts:106-117).",
    },
    { name: "limit", reason: "How many issues to return (src/cli/jira/jira.ts:107)." },
    { name: "site", reason: SITE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca jira`, one row per command path and alias. */
export const JIRA_ROWS: readonly ClassificationEntry[] = [
  entry("cli:jira assignee clear", "write", {
    reason: "Unassigns a Jira issue (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:134; src/cli/jira/jira.ts",
  }),
  entry("cli:jira assignee list", "read", {
    reason: "Lists assignable users (jira.listAssignableUsers).",
    source: "src/cli/specs/jira.ts:118; src/cli/jira/jira.ts",
    argumentRule: JIRA_ASSIGNEE_LIST_RULE,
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
    argumentRule: JIRA_ISSUE_READ_RULE,
  }),
  entry("cli:jira connection", "read", {
    reason: "Lists saved Jira site connections (jira.status).",
    source: "src/cli/specs/jira.ts:8; src/cli/jira/jira.ts",
    argumentRule: JIRA_CONNECTION_RULE,
  }),
  entry("cli:jira create", "write", {
    reason: "Creates a Jira issue (jira.createIssue).",
    source: "src/cli/specs/jira.ts:42; src/cli/jira/jira.ts",
  }),
  entry("cli:jira issue", "read", {
    reason: "Reads a Jira issue (jira.getIssue).",
    source: "src/cli/specs/jira.ts:15; src/cli/jira/jira.ts",
    argumentRule: JIRA_ISSUE_READ_RULE,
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
    argumentRule: JIRA_LIST_RULE,
  }),
  entry("cli:jira priority clear", "write", {
    reason: "Clears a Jira issue's priority (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:157; src/cli/jira/jira.ts",
  }),
  entry("cli:jira priority list", "read", {
    reason: "Lists priorities (jira.listPriorities).",
    source: "src/cli/specs/jira.ts:142; src/cli/jira/jira.ts",
    argumentRule: JIRA_SITE_READ_RULE,
  }),
  entry("cli:jira priority set", "write", {
    reason: "Sets a Jira issue's priority (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:149; src/cli/jira/jira.ts",
  }),
  entry("cli:jira project fields", "read", {
    reason: "Lists an issue type's create fields (jira.listCreateFields).",
    source: "src/cli/specs/jira.ts:74; src/cli/jira/jira.ts",
    argumentRule: JIRA_PROJECT_FIELDS_RULE,
  }),
  entry("cli:jira project list", "read", {
    reason: "Lists projects (jira.listProjects).",
    source: "src/cli/specs/jira.ts:60; src/cli/jira/jira.ts",
    argumentRule: JIRA_SITE_READ_RULE,
  }),
  entry("cli:jira project types", "read", {
    reason: "Lists a project's issue types (jira.listIssueTypes).",
    source: "src/cli/specs/jira.ts:67; src/cli/jira/jira.ts",
    argumentRule: JIRA_PROJECT_TYPES_RULE,
  }),
  entry("cli:jira search", "read", {
    reason: "Searches Jira with JQL (jira.searchIssues).",
    source: "src/cli/specs/jira.ts:31; src/cli/jira/jira.ts",
    argumentRule: JIRA_SEARCH_RULE,
  }),
  entry("cli:jira status list", "read", {
    reason: "Lists an issue's transitions (jira.listTransitions).",
    source: "src/cli/specs/jira.ts:98; src/cli/jira/jira.ts",
    argumentRule: JIRA_ISSUE_READ_RULE,
  }),
  entry("cli:jira status set", "write", {
    reason: "Transitions a Jira issue (jira.updateIssue).",
    source: "src/cli/specs/jira.ts:106; src/cli/jira/jira.ts",
  }),
];
