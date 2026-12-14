import { callerReach, type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/** Where Orca's runtime methods for automations live. */
const METHODS = "src/main/runtime/rpc/methods/automations/automations.ts";
/** Where Orca declares an automation's selectors. */
const SELECTORS = "src/shared/rpc-contract/automations/automation-selector-params.ts";
/** Where Orca checks a destination against the automation's own workspace host. */
const DESTINATION_CHECK =
  "src/main/persistence/scheduling-automations/automation-definition-operations.ts:101-108; src/main/persistence/scheduling-automations/automation-host-reselection.ts:63-73";
/** Where Orca stores a task source and copies it to each run. */
const SOURCE_LABEL =
  "src/main/runtime/integrations/automations/runtime-automation-controller.ts:172; src/main/persistence/scheduling-automations/automation-run-operations.ts:130";

/** The agent arguments and pre-check command each run uses, under `prefix`. */
function commandRows(method: string, prefix: string): RpcParameterReach[] {
  const agentArguments = [
    "extraAgentArgs",
    "launchSetupPatch.copy.agentArgs",
    "launchSetupPatch.copy.extraAgentArgs",
    "launchSetupPatch.sources.extraAgentArgs",
  ].map((parameter) =>
    valueReach(method, `${prefix}${parameter}`, {
      kind: "command",
      detail: "arguments for the agent each run starts",
      source: "src/shared/rpc-contract/automations/automation-params.ts:35-104",
    }),
  );
  return [
    ...agentArguments,
    valueReach(method, `${prefix}precheck.command`, {
      kind: "command",
      detail: "a command the host runs before each run to decide whether the run goes ahead",
      source: `${SELECTORS}:50-61`,
    }),
  ];
}

/** The task-source fields Orca keeps only as a label, under `prefix`. */
function sourceLabelRows(method: string, prefix: string): RpcParameterReach[] {
  return [
    "sourceContext.hostId",
    "sourceContext.providerIdentity.host",
    "sourceContext.providerIdentity.siteUrl",
    "sourceContext.providerIdentity.webUrl",
  ].map((parameter) =>
    selectorReach(method, `${prefix}${parameter}`, {
      selector: "record",
      detail:
        "where the task came from, stored with the automation and copied to each run as a label; the host contacts nothing with it",
      source: SOURCE_LABEL,
    }),
  );
}

/** The triggers and the run place of an automation, under `prefix`. */
function triggerAndPlaceRows(method: string, prefix: string): RpcParameterReach[] {
  return [
    selectorReach(method, `${prefix}on`, {
      selector: "third-party",
      detail:
        "the events that start a run: Slack, GitHub, Linear, Gmail or Calendar events through the host's connected accounts, or calls to a webhook Orca makes for it",
      source: "src/shared/rpc-contract/automation-bot-params.ts:59-130",
    }),
    selectorReach(method, `${prefix}runContext.hostId`, {
      selector: "other-machine",
      detail:
        "the execution host, this machine or a saved SSH target, whose workspace each run uses",
      source: "src/main/runtime/integrations/automations/runtime-automation-target.ts:54-61",
    }),
    selectorReach(method, `${prefix}runContext.path`, {
      selector: "record",
      detail: "must equal the resolved repository's path, or the call is refused",
      source: "src/main/runtime/integrations/automations/runtime-automation-run-context.ts:13-23",
    }),
  ];
}

/** The rows an automation's definition fields share between create and update, under `prefix`. */
function definitionRows(method: string, prefix: string): RpcParameterReach[] {
  return [
    ...commandRows(method, prefix),
    ...sourceLabelRows(method, prefix),
    ...triggerAndPlaceRows(method, prefix),
  ];
}

/** The rows of the destination a create or an update may pin. */
function destinationRows(method: string): RpcParameterReach[] {
  return ["destination", "destination.selector.targetId"].map((parameter) =>
    selectorReach(method, parameter, {
      selector: "record",
      detail:
        "this host or a saved SSH target; it must match the host the automation's workspace runs on, or the call is refused",
      source: DESTINATION_CHECK,
    }),
  );
}

const OWNER_ROWS: readonly RpcParameterReach[] = [
  "automation.cancelRun",
  "automation.delete",
  "automation.runNow",
  "automation.runs",
  "automation.show",
  "automation.update",
].map((method) =>
  selectorReach(method, "expectedOwner.selector.targetId", {
    selector: "record",
    detail:
      "an owner precondition: the call is refused unless the automation belongs to that saved SSH target",
    source: `${SELECTORS}:168-174`,
  }),
);

/** What the parameters of Orca's `automation` methods reach. */
export const RPC_AUTOMATION_PARAMETER_REACH: readonly RpcParameterReach[] = [
  callerReach("automation.create", "callerSessionId", {
    detail:
      "a native chat on the host that shows the saved automation; a bot's one-time wait can run in it",
    source: `${METHODS}:40-46,111-138`,
  }),
  callerReach("automation.update", "callerSessionId", {
    detail: "a native chat on the host that shows the updated automation",
    source: `${METHODS}:141-156`,
  }),
  ...definitionRows("automation.create", ""),
  ...definitionRows("automation.update", "updates."),
  ...destinationRows("automation.create"),
  ...destinationRows("automation.update"),
  ...OWNER_ROWS,
  ...[
    ["automation.create", "bot.chat.sessionId"],
    ["automation.update", "updates.bot.chat.sessionId"],
  ].map(([method = "", parameter = ""]) =>
    selectorReach(method, parameter, {
      selector: "record",
      detail:
        "one of the bot's chats, which each run is sent into; Orca refuses a chat that is not the bot's",
      source: "src/main/runtime/integrations/automations/runtime-automation-target.ts:240-249",
    }),
  ),
  selectorReach("automation.list", "selector.targetId", {
    selector: "record",
    detail: "keeps only the automations that belong to that saved SSH target; it contacts nothing",
    source: "src/main/persistence/scheduling-automations/automation-owner-projection.ts:159-203",
  }),
];
