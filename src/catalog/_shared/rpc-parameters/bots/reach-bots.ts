import {
  callerReach,
  pathReach,
  type ReachNote,
  type RpcParameterReach,
  selectorReach,
  valueReach,
} from "../reach-row.js";

/** Where Orca's runtime methods live; a short reference below is relative to it. */
const METHODS = "src/main/runtime/rpc/methods/";

/** A caller row's note, for a detail and a reference inside the methods folder. */
function callerNote(detail: string, reference: string): ReachNote {
  return { detail, source: `${METHODS}${reference}` };
}

/** `botId` names the bot; without it the calling chat's bot is used. */
const PICKS_THE_BOT =
  "names the bot chat the call comes from; without `botId` it picks that chat's bot, which `botId` can name anyway; Orca takes it from any caller on the host";

/** Orca acts as the calling chat's bot and has no `botId` to name another. */
const ACTS_AS_THE_BOT =
  "names the bot chat the call comes from; Orca acts as that chat's bot, and takes the claim from any caller on the host";

/** What `callerSessionId` does on each bots method that takes it from any caller on the host. */
const CALLER_SESSION_NOTES: Readonly<Record<string, ReachNote>> = {
  "bots.chat.reset": callerNote(
    "names the bot chat the call comes from; without `botId` it picks that chat's bot, and a claimed chat may reset only its own bot's Home Chat, while a call with no claim resets any",
    "bots-caller-home.ts:18",
  ),
  "bots.chats": callerNote(
    "names the bot chat the call comes from; without `botId` it picks that chat's bot, and it marks which listed chat is the asking one",
    "bots-chats.ts:63",
  ),
  "bots.chats.open": callerNote(
    "names the bot chat the call comes from; without `bot` or `botId` it picks that chat's bot, and a Look around chat is refused",
    "bots-chats.ts:116",
  ),
  "bots.composio.events": callerNote(
    "names the bot chat the call comes from; that chat's bot wins over `botId`, and its chat gets the card",
    "bots-composio.ts:136",
  ),
  "bots.composio.setup": callerNote(
    "names the bot chat the call comes from; that chat's bot wins over `botId`, and its chat gets the card",
    "bots-composio.ts:136",
  ),
  "bots.connector.offer": callerNote(ACTS_AS_THE_BOT, "bots-connector-offer.ts:37"),
  "bots.connectors": callerNote(ACTS_AS_THE_BOT, "bots-connectors.ts:46"),
  "bots.createOffer": callerNote(ACTS_AS_THE_BOT, "bots-create-offer.ts:212"),
  "bots.googleSetup.read": callerNote(
    "names the bot chat the call comes from; it refuses a Look around run and picks the chat the setup's cards go to, while the bot's tool token says which bot is asking",
    "bots-google-setup.ts:72",
  ),
  "bots.googleSetup.write": callerNote(
    "names the bot chat the call comes from; it refuses a Look around run and picks the chat the setup's cards go to, while the bot's tool token says which bot is asking",
    "bots-google-setup.ts:72",
  ),
  "bots.import.done": callerNote(ACTS_AS_THE_BOT, "bots-import.ts:27"),
  "bots.import.plan": callerNote(ACTS_AS_THE_BOT, "bots-import.ts:27"),
  "bots.items.list": callerNote(
    "names the bot chat the call comes from; without `botId` it picks that chat's bot, and `here` narrows the list to that chat",
    "bots-items-caller.ts:89",
  ),
  "bots.lookAround.set": callerNote(PICKS_THE_BOT, "bots-look-around.ts:61"),
  "bots.memory.forget": callerNote(
    "names the bot chat the call comes from; without `botId` it picks that chat's bot, and the memory history credits the change to that chat",
    "bots-memory.ts:55",
  ),
  "bots.suggest": callerNote(
    "names the Look around run the suggestion comes from; any running one can be named, and the suggestion goes to its bot",
    "bots-look-around.ts:97",
  ),
  "bots.work.forget": callerNote(
    "names the conversation whose work is forgotten; any chat can be named",
    "bots-work.ts:50",
  ),
  "bots.work.list": callerNote(
    "names the bot chat the call comes from; without `botId` it picks that chat's bot, and a chat's bot may not name another bot",
    "bots-work.ts:17",
  ),
};

/** The bot tool methods whose bot is `botId`, else the calling chat's. */
const TOOL_METHODS = [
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

/** The bot tool sign-in methods whose sign-in belongs to the calling chat's bot, else the owner. */
const SIGN_IN_METHODS = [
  "bots.tools.signIn.cancel",
  "bots.tools.signIn.finish",
  "bots.tools.signIn.start",
  "bots.tools.signIn.wait",
];

const TOOL_CALLER_NOTE = callerNote(
  `${PICKS_THE_BOT}; a Look around chat is refused changes`,
  "bots-tools-target.ts:11",
);

const SIGN_IN_CALLER_NOTE = callerNote(
  "names the bot chat the call comes from; a bot's chat makes it that bot's sign-in and any other value the owner's; Orca takes it from any caller on the host",
  "bots-tools-owned-sign-in.ts:30",
);

/** Where Orca takes a bot tool's server configuration. */
const TOOL_CONFIG = "src/shared/bot-tools.ts:100";

/** Where a bot item's attached files are copied from the host into the chat attachment store. */
const ITEM_FILES = "src/main/bots/bot-item-comment-attachments.ts:68";

/** The bot item writes, whose `callerSessionId` Orca checks against the session it verified. */
const ITEM_WRITE_METHODS = [
  "bots.items.add",
  "bots.items.cancel",
  "bots.items.comment",
  "bots.items.done",
  "bots.items.link",
  "bots.items.reassign",
  "bots.items.set",
];
/** A bot item write's caller note. */
const ITEM_WRITER_NOTE = callerNote(
  "names the bot chat writing the item; Orca checks it against the session it verified for the call and refuses any other",
  "bots-items-write-support.ts:38-50",
);

/** The Google setup methods that take a bot's tool token. */
const GOOGLE_SETUP_METHODS = ["bots.googleSetup.read", "bots.googleSetup.write"];

const CALLER_ROWS: readonly RpcParameterReach[] = [
  ...Object.entries(CALLER_SESSION_NOTES).map(([method, note]) =>
    callerReach(method, "callerSessionId", note),
  ),
  ...TOOL_METHODS.map((method) => callerReach(method, "callerSessionId", TOOL_CALLER_NOTE)),
  ...SIGN_IN_METHODS.map((method) => callerReach(method, "callerSessionId", SIGN_IN_CALLER_NOTE)),
  ...ITEM_WRITE_METHODS.map((method) => callerReach(method, "callerSessionId", ITEM_WRITER_NOTE)),
  callerReach(
    "bots.offer.answer",
    "sessionId",
    callerNote(
      "names the bot chat the owner's card answer goes into, as the owner; without it the answer goes to the bot's Chat",
      "bots-offer-answer.ts:14-46,51-67",
    ),
  ),
  callerReach(
    "bots.items.show",
    "callerSessionId",
    callerNote(
      "names the bot chat asking; the handler shows the item by number or id and does not use it",
      "bots-items.ts:96-110",
    ),
  ),
];

const TOOL_CONFIG_ROWS: readonly RpcParameterReach[] = [
  "bots.tools.add",
  "bots.tools.update",
].flatMap((method) => [
  valueReach(method, "config.args", {
    kind: "command",
    detail: "the arguments of the command the bot's agent starts as an MCP server",
    source: TOOL_CONFIG,
  }),
  valueReach(method, "config.command", {
    kind: "command",
    detail: "a program the bot's agent starts on the host as an MCP server",
    source: TOOL_CONFIG,
  }),
  valueReach(method, "config.env", {
    kind: "secret",
    detail:
      "environment values for the server's command; they can carry keys, and Orca stores them as credentials",
    source: TOOL_CONFIG,
  }),
  valueReach(method, "config.headers", {
    kind: "secret",
    detail:
      "headers sent to the server's address; they can carry keys, and Orca stores them as credentials",
    source: TOOL_CONFIG,
  }),
  selectorReach(method, "config.url", {
    selector: "third-party",
    detail: "the address of an MCP server the bot's agent calls; the caller chooses the endpoint",
    source: TOOL_CONFIG,
  }),
]);

const SECRET_ROWS: readonly RpcParameterReach[] = [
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
    source: `${METHODS}bots-connect.ts:72`,
  }),
  valueReach("bots.slack.saveGrant", "refreshToken", {
    kind: "secret",
    detail: "a Slack refresh token the Orca cloud keeps for the bots' Slack apps",
    source: `${METHODS}bots-slack.ts:158`,
  }),
  valueReach("bots.tools.finishSignIn", "address", {
    kind: "secret",
    detail: "the pasted redirect address, which carries the sign-in's authorization code",
    source: `${METHODS}bots-tools.ts:297`,
  }),
  valueReach("bots.tools.signIn.finish", "query", {
    kind: "secret",
    detail: "the returned query, which carries the sign-in's authorization code",
    source: `${METHODS}bots-tools-owned-sign-in.ts:89`,
  }),
  ...GOOGLE_SETUP_METHODS.map((method) =>
    valueReach(method, "botToken", {
      kind: "secret",
      callerOnly: true,
      detail:
        "a bot's tool token; it only narrows the call to that bot's own setup, and anything the CLI sends counts as a bot",
      source: `${METHODS}bots-google-setup.ts:66`,
    }),
  ),
];

const COMMAND_AND_SWITCH_ROWS: readonly RpcParameterReach[] = [
  valueReach("bots.create", "permissionMode", {
    kind: "switch",
    raisesTo: "exec",
    detail: "the new bot's agent permission mode, which can let its agent act without asking",
    source: "src/shared/rpc-contract/bots-lifecycle-params.ts:56",
  }),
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
    source: `${METHODS}bots-look-around.ts:187`,
  }),
  valueReach("bots.tools.add", "source", {
    kind: "command",
    detail:
      "a pasted MCP server address or the command line that starts the server, which the bot's agent then runs",
    source: "src/shared/rpc-contract/bots-tools-params.ts:21",
  }),
  valueReach("bots.update", "updates.lookAround.on", {
    kind: "switch",
    raisesTo: "exec",
    detail: "turns on scheduled Look around runs, which start the bot's agent",
    source: `${METHODS}bots.ts:173`,
  }),
  valueReach("bots.update", "updates.tidyUp.on", {
    kind: "switch",
    raisesTo: "exec",
    detail: "turns on scheduled memory tidy-ups, which start the bot's agent",
    source: `${METHODS}bots.ts:173`,
  }),
];

const PATH_ROWS: readonly RpcParameterReach[] = [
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
  pathReach("bots.groups.send", "images", {
    access: "read",
    scope: "attachment-store",
    detail:
      "images in Orca's chat attachment store; only the host's own window may name other host files, which are then copied in",
    source: "src/main/bots/bot-group-delivery.ts:78",
  }),
  pathReach("bots.items.comment", "files", {
    access: "read",
    scope: "host",
    detail:
      "absolute host paths Orca copies into the chat attachment store and posts with the comment",
    source: ITEM_FILES,
  }),
  pathReach("bots.items.set", "files", {
    access: "read",
    scope: "host",
    detail:
      "absolute host paths Orca copies into the chat attachment store and posts with the change",
    source: ITEM_FILES,
  }),
];

const SELECTOR_ROWS: readonly RpcParameterReach[] = [
  selectorReach("bots.chatTree", "chatId", {
    selector: "record",
    detail: "one chat of the bot's tree, read as a page in the viewer's own view of it",
    source: `${METHODS}bots-chat-tree.ts:69-77`,
  }),
  ...[
    "bots.groups.read",
    "bots.groups.renameThread",
    "bots.groups.send",
    "bots.groups.stop",
    "bots.groups.turnRows",
  ].map((method) =>
    selectorReach(method, "threadId", {
      selector: "record",
      detail: "a thread of the group the runtime records; the owner alone may call",
      source: `src/main/bots/bot-group-delivery.ts:58; ${METHODS}bot-groups.ts:85-160`,
    }),
  ),
  selectorReach("bots.sendRunAgain", "sessionId", {
    selector: "record",
    detail:
      "the bot's chat that holds the run, whose text Orca sends into it once more; the owner alone may call",
    source: `${METHODS}bots-run-send-again.ts:44-56,101-118`,
  }),
  selectorReach("bots.createOffer", "on", {
    selector: "other-machine",
    detail: "a saved paired server the offer is for; Orca asks it whether the name is free",
    source: `${METHODS}bots-create-offer.ts:67`,
  }),
  ...["bots.groups.create", "bots.groups.update"].map((method) =>
    selectorReach(method, "remoteBots[].environmentId", {
      selector: "other-machine",
      detail: "a paired server whose bot joins the group; the group's messages go to it",
      source: "src/shared/bots/bot-group-record-schema.ts:58",
    }),
  ),
  selectorReach("bots.share.publish", "link", {
    selector: "record",
    detail:
      "an existing share link of the bot's at the Orca cloud, which the publish updates in place",
    source: `${METHODS}bots-share.ts:65`,
  }),
  selectorReach("bots.skillProjects.scan", "repoIds", {
    selector: "record",
    detail: "repositories the runtime records; their skills are listed",
    source: `${METHODS}bots.ts:180`,
  }),
  selectorReach("bots.takeOver", "takeOver.workspace.environment", {
    selector: "other-machine",
    detail:
      "the paired server the workspace runs on; Orca marks the workspace there as handed over",
    source: `${METHODS}bots-take-over.ts:105`,
  }),
  selectorReach("bots.takeOver", "takeOver.workspace.id", {
    selector: "record",
    detail: "a workspace the runtime or the paired server records, which Orca marks as handed over",
    source: `${METHODS}bots-take-over.ts:103`,
  }),
  selectorReach("bots.teamShares.add", "emails", {
    selector: "third-party",
    detail: "any email addresses; the Orca cloud mails each an invite to the bot",
    source: "src/shared/rpc-contract/bots-team-shares-params.ts:12",
  }),
  ...["updates.addMembers[].avatarUrl", "updates.members[].avatarUrl"].map((parameter) =>
    selectorReach("bots.update", parameter, {
      selector: "third-party",
      detail: "an https picture address on a connector's avatar host, which Orca's windows show",
      source: "src/shared/connector-message-asker.ts:98",
    }),
  ),
];

/** What the parameters of the runtime's bots methods reach, by kind of row. */
export const RPC_BOT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...CALLER_ROWS,
  ...TOOL_CONFIG_ROWS,
  ...SECRET_ROWS,
  ...COMMAND_AND_SWITCH_ROWS,
  ...PATH_ROWS,
  ...SELECTOR_ROWS,
];
