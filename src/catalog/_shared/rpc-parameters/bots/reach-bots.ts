import {
  callerReach,
  pathReach,
  type RpcParameterReach,
  selectorReach,
  valueReach,
} from "../reach-row.js";

/** Orca's bots methods, by file. */
const BOTS_METHODS = "src/main/runtime/rpc/methods/";

/** Where a bot tool method picks its bot: `botId`, else the calling chat's bot. */
const TOOLS_TARGET = `${BOTS_METHODS}bots-tools-target.ts:11`;

/** The bot tool methods whose `callerSessionId` picks the bot when `botId` is absent. */
const TOOL_METHODS_WITH_CALLER_SESSION = [
  "bots.tools.add",
  "bots.tools.cancelProblems",
  "bots.tools.connect",
  "bots.tools.context",
  "bots.tools.details",
  "bots.tools.finishSignIn",
  "bots.tools.list",
  "bots.tools.problems",
  "bots.tools.remove",
  "bots.tools.setHostMcpServers",
  "bots.tools.signInStatus",
  "bots.tools.update",
];

/** The bot tool sign-in methods whose `callerSessionId` says whose sign-in it is. */
const SIGN_IN_METHODS_WITH_CALLER_SESSION = [
  "bots.tools.signIn.cancel",
  "bots.tools.signIn.finish",
  "bots.tools.signIn.start",
  "bots.tools.signIn.wait",
];

/** The methods that act as the bot whose chat `callerSessionId` names, with where Orca reads it. */
const ACTS_AS_CHAT_BOT: Readonly<Record<string, string>> = {
  "bots.chat.reset": "bots.ts:50",
  "bots.chats": "bots-chats.ts:68",
  "bots.chats.open": "bots-chats.ts:121",
  "bots.composio.events": "bots-composio.ts:136",
  "bots.composio.setup": "bots-composio.ts:136",
  "bots.connector.offer": "bots-connector-offer.ts:139",
  "bots.connectors": "bots-connectors.ts:46",
  "bots.createOffer": "bots-create-offer.ts:212",
  "bots.import.done": "bots-import.ts:27",
  "bots.import.plan": "bots-import.ts:27",
  "bots.items.list": "bots-items-caller.ts:89",
  "bots.lookAround.set": "bots-look-around.ts:30",
  "bots.memory.forget": "bots-memory.ts:55",
  "bots.suggest": "bots-look-around.ts:61",
  "bots.work.forget": "bots-work.ts:50",
  "bots.work.list": "bots-work.ts:17",
};

/** The Google setup methods whose `callerSessionId` refuses a Look around run and picks the setup's chat. */
const GOOGLE_SETUP_METHODS = ["bots.googleSetup.read", "bots.googleSetup.write"];

/** The bot tool methods that take a server's configuration. */
const TOOL_CONFIG_METHODS = ["bots.tools.add", "bots.tools.update"];

/** Where Orca takes a bot tool's server configuration. */
const TOOL_CONFIG_SOURCE = "src/shared/bot-tools.ts:100";

/** Where a bot item's attached files are copied from the host into the chat attachment store. */
const ITEM_FILES_SOURCE = "src/main/bots/bot-item-comment-attachments.ts:68";

function callerRows(): RpcParameterReach[] {
  const tools = TOOL_METHODS_WITH_CALLER_SESSION.map((method) =>
    callerReach(method, "callerSessionId", {
      detail:
        "names the bot chat the call comes from; without `botId` it picks that chat's bot, which `botId` can name anyway, and a Look around chat is refused changes; Orca takes it from any caller on the host",
      source: TOOLS_TARGET,
    }),
  );
  const signIns = SIGN_IN_METHODS_WITH_CALLER_SESSION.map((method) =>
    callerReach(method, "callerSessionId", {
      detail:
        "names the bot chat the call comes from; a bot's chat makes it that bot's sign-in, any other value the owner's; Orca takes it from any caller on the host",
      source: `${BOTS_METHODS}bots-tools-owned-sign-in.ts:30`,
    }),
  );
  const chatBots = Object.entries(ACTS_AS_CHAT_BOT).map(([method, at]) =>
    callerReach(method, "callerSessionId", {
      detail:
        "names the bot chat the call comes from; Orca acts as that chat's bot and takes the claim from any caller on the host, refusing it only over a pairing",
      source: `${BOTS_METHODS}${at}`,
    }),
  );
  const googleSetups = GOOGLE_SETUP_METHODS.map((method) =>
    callerReach(method, "callerSessionId", {
      detail:
        "names the bot chat the call comes from; it refuses a Look around run and picks the chat the setup's cards go to, and the bot's tool token, not this, says which bot is asking",
      source: `${BOTS_METHODS}bots-google-setup.ts:72`,
    }),
  );
  return [...tools, ...signIns, ...chatBots, ...googleSetups];
}

function toolConfigRows(): RpcParameterReach[] {
  return TOOL_CONFIG_METHODS.flatMap((method) => [
    valueReach(method, "config.args", {
      kind: "command",
      detail: "the arguments of the command the bot's agent starts as an MCP server",
      source: TOOL_CONFIG_SOURCE,
    }),
    valueReach(method, "config.command", {
      kind: "command",
      detail: "a program the bot's agent starts on the host as an MCP server",
      source: TOOL_CONFIG_SOURCE,
    }),
    valueReach(method, "config.env", {
      kind: "secret",
      detail:
        "environment values for the server's command; they can carry keys, and Orca stores them as credentials",
      source: TOOL_CONFIG_SOURCE,
    }),
    valueReach(method, "config.headers", {
      kind: "secret",
      detail:
        "headers sent to the server's address; they can carry keys, and Orca stores them as credentials",
      source: TOOL_CONFIG_SOURCE,
    }),
    selectorReach(method, "config.url", {
      selector: "third-party",
      detail: "the address of an MCP server the bot's agent calls; the caller chooses the endpoint",
      source: TOOL_CONFIG_SOURCE,
    }),
  ]);
}

function secretRows(): RpcParameterReach[] {
  return [
    valueReach("bots.tools.add", "source", {
      kind: "command",
      detail:
        "a pasted MCP server address or the command line that starts the server, which the bot's agent then runs",
      source: "src/shared/rpc-contract/bots-tools-params.ts:21",
    }),
    valueReach("bots.access.redeem", "token", {
      kind: "secret",
      detail: "an access link's token, which the Orca cloud spends to grant a person a bot",
      source: "src/main/bots/bot-access-host.ts:195",
    }),
    valueReach("bots.composio.setKey", "key", {
      kind: "secret",
      detail: "a Composio API key the runtime stores for the bots",
      source: "src/main/composio/composio-bots.ts:92",
    }),
    valueReach("bots.connect.redeem", "result", {
      kind: "secret",
      detail: "a connect link's code, which the Orca cloud redeems for an account connection",
      source: `${BOTS_METHODS}bots-connect.ts:72`,
    }),
    valueReach("bots.slack.saveGrant", "refreshToken", {
      kind: "secret",
      detail: "a Slack refresh token the Orca cloud keeps for the bots' Slack apps",
      source: `${BOTS_METHODS}bots-slack.ts:158`,
    }),
    valueReach("bots.tools.finishSignIn", "address", {
      kind: "secret",
      detail: "the pasted redirect address, which carries the sign-in's authorization code",
      source: `${BOTS_METHODS}bots-tools.ts:297`,
    }),
    valueReach("bots.tools.signIn.finish", "query", {
      kind: "secret",
      detail: "the returned query, which carries the sign-in's authorization code",
      source: `${BOTS_METHODS}bots-tools-owned-sign-in.ts:89`,
    }),
    ...GOOGLE_SETUP_METHODS.map((method) =>
      valueReach(method, "botToken", {
        kind: "secret",
        callerOnly: true,
        detail:
          "a bot's tool token; it only narrows the call to that bot's own setup, and anything the CLI sends counts as a bot",
        source: `${BOTS_METHODS}bots-google-setup.ts:66`,
      }),
    ),
  ];
}

function switchRows(): RpcParameterReach[] {
  return [
    valueReach("bots.delete", "deleteFolder", {
      kind: "switch",
      raisesTo: "destructive",
      detail: "also deletes the bot's home folder from the host",
      source: "src/shared/rpc-contract/bots-lifecycle-params.ts:231",
    }),
    valueReach("bots.lookAround.set", "on", {
      kind: "switch",
      raisesTo: "exec",
      detail: "turns on scheduled Look around runs, which start the bot's agent",
      source: `${BOTS_METHODS}bots-look-around.ts:187`,
    }),
    valueReach("bots.update", "updates.lookAround.on", {
      kind: "switch",
      raisesTo: "exec",
      detail: "turns on scheduled Look around runs, which start the bot's agent",
      source: `${BOTS_METHODS}bots.ts:173`,
    }),
    valueReach("bots.update", "updates.tidyUp.on", {
      kind: "switch",
      raisesTo: "exec",
      detail: "turns on scheduled memory tidy-ups, which start the bot's agent",
      source: `${BOTS_METHODS}bots.ts:173`,
    }),
  ];
}

function pathRows(): RpcParameterReach[] {
  return [
    pathReach("bots.create", "importFrom.files", {
      access: "read",
      scope: "host",
      detail:
        "files on the host the owner dropped in beside an imported bot's folder; the import reads them",
      source: "src/shared/bots/bot-import.ts:31",
    }),
    pathReach("bots.create", "importFrom.path", {
      access: "read",
      scope: "host",
      detail: "an imported bot's folder or export on the host, which the import reads",
      source: "src/shared/bots/bot-import.ts:27",
    }),
    pathReach("bots.googleSetup.importHostKey", "file", {
      access: "read",
      scope: "download-name",
      detail:
        "a file name in the bot's downloads folder; Orca keeps its last segment and imports that file as the Google client key",
      source: "src/main/google/google-setup-saved-key.ts:105",
    }),
    pathReach("bots.items.comment", "files", {
      access: "read",
      scope: "host",
      detail:
        "absolute host paths Orca copies into the chat attachment store and posts with the comment",
      source: ITEM_FILES_SOURCE,
    }),
    pathReach("bots.items.set", "files", {
      access: "read",
      scope: "host",
      detail:
        "absolute host paths Orca copies into the chat attachment store and posts with the change",
      source: ITEM_FILES_SOURCE,
    }),
  ];
}

function selectorRows(): RpcParameterReach[] {
  const remoteBots = ["bots.groups.create", "bots.groups.update"].map((method) =>
    selectorReach(method, "remoteBots[].environmentId", {
      selector: "other-machine",
      detail: "a paired server whose bot joins the group; the group's messages go to it",
      source: "src/shared/bots/bot-group-record-schema.ts:58",
    }),
  );
  const avatars = ["updates.addMembers[].avatarUrl", "updates.members[].avatarUrl"].map(
    (parameter) =>
      selectorReach("bots.update", parameter, {
        selector: "third-party",
        detail: "an https picture address on a connector's avatar host, which Orca's windows show",
        source: "src/shared/connector-message-asker.ts:98",
      }),
  );
  return [
    ...remoteBots,
    ...avatars,
    selectorReach("bots.createOffer", "on", {
      selector: "other-machine",
      detail: "a saved paired server the offer is for; Orca asks it whether the name is free",
      source: `${BOTS_METHODS}bots-create-offer.ts:67`,
    }),
    selectorReach("bots.takeOver", "takeOver.workspace.environment", {
      selector: "other-machine",
      detail:
        "the paired server the workspace runs on; Orca marks the workspace there as handed over",
      source: `${BOTS_METHODS}bots-take-over.ts:105`,
    }),
  ];
}

/** What the parameters of the runtime's bots methods reach, by method, then by parameter. */
export const RPC_BOT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...callerRows(),
  ...toolConfigRows(),
  ...secretRows(),
  ...switchRows(),
  ...pathRows(),
  ...selectorRows(),
];
