import { callerReach, type RpcParameterReach, selectorReach } from "../reach-row.js";

/** Where Orca acts as the bot of the chat a connector call names. */
const ACT_AS_BOT = "src/main/runtime/rpc/methods/connector-act.ts:117-130";

/** Where the owner's Slack mirror methods pick a bot's chat. */
const MIRROR_CHAT = "src/main/runtime/rpc/methods/connectors/connector-slack-mirror.ts:23-61";

/** What the parameters of the runtime's connector methods reach, by method, then by parameter. */
export const RPC_CONNECTOR_PARAMETER_REACH: readonly RpcParameterReach[] = [
  callerReach("connector.act", "sessionId", {
    detail:
      "can name any bot's chat: Orca acts as that chat's bot, and checks the caller against the chat only to say whom a post acts for",
    source: `${ACT_AS_BOT}; src/main/runtime/rpc/methods/connector-act.ts:233-238`,
  }),
  callerReach("connector.leaveThread", "sessionId", {
    detail:
      "names the calling bot chat; Orca checks it against the verified calling chat and refuses any other",
    source: "src/main/runtime/rpc/methods/connector-leave-thread.ts:42-52",
  }),
  callerReach("connector.react", "sessionId", {
    detail: "can name any bot's chat: Orca reacts as that chat's bot",
    source: `src/main/runtime/rpc/methods/connector-react.ts:39-53; ${ACT_AS_BOT}`,
  }),
  callerReach("connector.reply", "paneKey", {
    detail:
      "can name any pane: Orca posts into the cloud conversation that pane answers, as its bot",
    source: "src/main/runtime/rpc/methods/connectors/connector.ts:50-68",
  }),
  callerReach("connector.reply", "sessionId", {
    detail:
      "can name any chat: Orca posts into the cloud conversation that chat answers, as its bot",
    source: "src/main/runtime/rpc/methods/connectors/connector.ts:50-68",
  }),
  ...[
    "connector.slackMirror.post",
    "connector.slackMirror.set",
    "connector.slackMirror.status",
  ].map((method) =>
    selectorReach(method, "sessionId", {
      selector: "record",
      detail:
        "picks the bot chat, one the host records, whose Slack thread mirror the owner changes or reads",
      source: MIRROR_CHAT,
    }),
  ),
  callerReach("connector.wakeReplyPlace", "sessionId", {
    detail:
      "names the calling bot chat; Orca checks it against the verified calling chat and answers any other with no place",
    source: "src/main/runtime/rpc/methods/connectors/connector.ts:135-141",
  }),
];
