import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for connected services (Jira, Linear) reach, by method, then by parameter. */
export const RPC_INTEGRATION_PARAMETER_REACH: readonly RpcParameterReach[] = [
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
