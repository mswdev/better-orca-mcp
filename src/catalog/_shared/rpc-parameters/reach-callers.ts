import { callerReach, type RpcParameterReach } from "./reach-row.js";

/** Where Orca declares which orchestration parameter names the caller. */
const ORCHESTRATION_CALLER_FIELDS =
  "src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts:35";
/** Where Orca builds a worktree's creation from the caller's terminal and agent session. */
const WORKTREE_CREATE_CALLER =
  "src/main/runtime/rpc/methods/workspaces/worktree-create-args.ts:147";

/** The Google methods whose `callerSessionId` names the bot chat a call comes from. */
const GOOGLE_METHODS_WITH_CALLER_SESSION = [
  "google.bot.connected",
  "google.bot.set",
  "google.calendar.calendars",
  "google.calendar.create",
  "google.calendar.delete",
  "google.calendar.get",
  "google.calendar.list",
  "google.calendar.respond",
  "google.calendar.suggestTime",
  "google.calendar.update",
  "google.client.export",
  "google.client.import",
  "google.contacts.find",
  "google.default.set",
  "google.disconnect",
  "google.docs.append",
  "google.docs.comment",
  "google.docs.create",
  "google.docs.read",
  "google.docs.replace",
  "google.drive.download",
  "google.drive.list",
  "google.drive.mkdir",
  "google.drive.move",
  "google.drive.read",
  "google.drive.search",
  "google.drive.share",
  "google.drive.upload",
  "google.gmail.attachment",
  "google.gmail.draft",
  "google.gmail.modify",
  "google.gmail.read",
  "google.gmail.search",
  "google.gmail.send",
  "google.sheets.append",
  "google.sheets.create",
  "google.sheets.read",
  "google.sheets.upsert",
  "google.sheets.write",
  "google.signIn.start",
  "google.status",
];

/** The Linear methods whose `context.terminalHandle` names the caller's terminal for `--current`. */
const LINEAR_METHODS_WITH_CALLER_TERMINAL = [
  "linear.issueAddComment",
  "linear.issueAttachLink",
  "linear.issueContext",
  "linear.issueCreate",
  "linear.issueRelationWrite",
  "linear.issueSetState",
  "linear.issueUpdateTask",
  "linear.saveIssue",
];

/** The orchestration methods whose `from` Orca declares as the calling party. */
const ORCHESTRATION_METHODS_FROM_CALLER = [
  "orchestration.approvalAnswer",
  "orchestration.ask",
  "orchestration.dispatch",
  "orchestration.gateCreate",
  "orchestration.gateList",
  "orchestration.gateResolve",
  "orchestration.reply",
  "orchestration.runCreate",
  "orchestration.runCurrent",
  "orchestration.runUse",
  "orchestration.send",
  "orchestration.workerStart",
];

/** Where Orca refuses only a paired Orca's coordinator address as a claimed caller or pane. */
const PEER_ADDRESS_REFUSAL =
  "src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts:86";

/** The Linear methods whose `context.worktreeId` names the caller's worktree for `--current`. */
const LINEAR_METHODS_WITH_CALLER_WORKTREE = [
  "linear.issueAddComment",
  "linear.issueAttachLink",
  "linear.issueContext",
  "linear.issueCreate",
  "linear.issueRelationWrite",
  "linear.issueSetState",
  "linear.issueUpdateTask",
  "linear.saveIssue",
];

/** The orchestration task methods whose `callerTerminalHandle` names the calling coordinator. */
const ORCHESTRATION_TASK_METHODS = [
  "orchestration.taskCreate",
  "orchestration.taskList",
  "orchestration.taskUpdate",
];

/**
 * The parameters that say who the caller is: an agent session, a bot's chat or a terminal. Orca's
 * CLI fills them from its environment, which this server strips, so a caller of this server can
 * name any identity the parameter accepts.
 */
export const RPC_CALLER_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...GOOGLE_METHODS_WITH_CALLER_SESSION.map((method) =>
    callerReach(method, "callerSessionId", {
      detail:
        "names the bot chat the call comes from; it counts only beside that bot's own token, so naming another chat can narrow a call and never widen it",
      source: "src/main/runtime/rpc/google-caller-api.ts:95",
    }),
  ),
  ...LINEAR_METHODS_WITH_CALLER_TERMINAL.map((method) =>
    callerReach(method, "context.terminalHandle", {
      detail:
        "names the caller's terminal, whose worktree's linked issue `current` acts on; naming another terminal acts on that worktree's issue",
      source: "src/main/runtime/integrations/linear/runtime-linear-team-write-commands.ts:232",
    }),
  ),
  callerReach("linear.issueAddComment", "callerSessionId", {
    detail: "names the chat whose current turn the comment is credited to; any chat can be named",
    source: "src/main/runtime/rpc/methods/integrations/linear/linear-agent-access.ts:144",
  }),
  callerReach("linear.resolveCurrentIssue", "terminalHandle", {
    detail:
      "names the caller's terminal, whose worktree's linked issue is resolved; naming another terminal resolves that worktree's issue",
    source: "src/main/runtime/rpc/methods/integrations/linear/linear-agent-access.ts:112",
  }),
  callerReach("bots.roster", "callerSessionId", {
    detail:
      "names the bot chat the call comes from, which marks that bot as the caller in the roster; ignored from a paired device",
    source: "src/main/runtime/rpc/methods/bots.ts:133",
  }),
  callerReach("bots.roster", "callerTerminalHandle", {
    detail: "names the caller's terminal, whose bot the paired servers' rosters are asked about",
    source: "src/main/runtime/rpc/methods/bots.ts:162",
  }),
  ...ORCHESTRATION_METHODS_FROM_CALLER.map((method) =>
    callerReach(method, "from", {
      detail:
        "names the calling party (a terminal handle); Orca checks the method's rule against it, so naming another party acts as that party",
      source: ORCHESTRATION_CALLER_FIELDS,
    }),
  ),
  ...ORCHESTRATION_TASK_METHODS.map((method) =>
    callerReach(method, "callerTerminalHandle", {
      detail:
        "names the calling coordinator's terminal; naming another acts on that coordinator's run",
      source: ORCHESTRATION_CALLER_FIELDS,
    }),
  ),
  ...LINEAR_METHODS_WITH_CALLER_WORKTREE.map((method) =>
    callerReach(method, "context.worktreeId", {
      detail:
        "names the caller's worktree, whose linked issue `current` acts on; naming another acts on that worktree's issue",
      source: "src/cli/linear/linear-request-builders.ts:175",
    }),
  ),
  callerReach("linear.resolveCurrentIssue", "worktreeId", {
    detail:
      "names the caller's worktree, whose linked issue is resolved; naming another resolves that worktree's issue",
    source: "src/main/runtime/rpc/methods/integrations/linear/linear-agent-access.ts:112",
  }),
  callerReach("orchestration.dispatchShow", "from", {
    detail:
      "names the caller; used only as the coordinator in the preview preamble of a task not yet dispatched",
    source: "src/main/runtime/rpc/methods/orchestration/runs/dispatch-methods.ts:277",
  }),
  callerReach("orchestration.run", "from", {
    detail: "names the coordinator the run starts as",
    source: "src/main/runtime/rpc/methods/orchestration/gates/gates.ts:33",
  }),
  callerReach("orchestration.check", "terminalPaneKey", {
    detail:
      "the caller's pane key, sent with `terminal`; any local pane can be named, and only a paired Orca's coordinator address is refused",
    source: PEER_ADDRESS_REFUSAL,
  }),
  ...["orchestration.send", "orchestration.taskUpdate"].map((method) =>
    callerReach(method, "senderPaneKey", {
      detail:
        "the caller's pane key, sent with its caller field; any local pane can be named, and only a paired Orca's coordinator address is refused",
      source: PEER_ADDRESS_REFUSAL,
    }),
  ),
  callerReach("browser.openUrl", "fromTabId", {
    detail: "names the caller's tab, beside which the new tab opens; it grants nothing",
    source: "src/cli/browser/browser-tab.ts:31",
  }),
  callerReach("browser.tabCreate", "splitFromTabId", {
    detail: "names the caller's tab, beside which the split opens; it grants nothing",
    source: "src/cli/browser/browser-tab.ts:95",
  }),
  callerReach("orchestration.check", "terminal", {
    detail: "names the terminal whose mail is read; naming another reads and acknowledges its mail",
    source: ORCHESTRATION_CALLER_FIELDS,
  }),
  callerReach("worktree.create", "callerTerminalHandle", {
    detail: "names the caller's terminal, which can choose the new worktree's parent",
    source: WORKTREE_CREATE_CALLER,
  }),
  callerReach("worktree.create", "callerAgentSessionId", {
    detail: "names the caller's agent session, which the new worktree records as its creator",
    source: WORKTREE_CREATE_CALLER,
  }),
  callerReach("worktree.create", "cliProvenanceRequest.callerTerminalHandle", {
    detail: "names the caller's terminal, recorded as where the worktree was asked for",
    source: WORKTREE_CREATE_CALLER,
  }),
  callerReach("pairing.createOffer", "callerTerminalHandle", {
    detail:
      "can name any terminal: Orca records the new device as created by the paired device that opened it, and rotation then revokes that device's unused offers",
    source: "src/main/runtime/rpc/server/pairing/paired-terminal-creators.ts:36-43",
  }),
  callerReach("worktree.resolveCallerParent", "callerTerminalHandle", {
    detail: "names the caller's terminal, whose worktree is answered as the parent",
    source: "src/main/runtime/rpc/methods/workspaces/worktree.ts:82",
  }),
  ...["agent.launch", "agent.launchReplay"].flatMap((method) => [
    callerReach(method, "target.create.callerTerminalHandle", {
      detail: "names the caller's terminal, which can choose the new worktree's parent",
      source: WORKTREE_CREATE_CALLER,
    }),
    callerReach(method, "target.create.callerAgentSessionId", {
      detail: "names the caller's agent session, which the new worktree records as its creator",
      source: WORKTREE_CREATE_CALLER,
    }),
    callerReach(method, "target.create.cliProvenanceRequest.callerTerminalHandle", {
      detail: "names the caller's terminal, recorded as where the worktree was asked for",
      source: WORKTREE_CREATE_CALLER,
    }),
  ]),
];
