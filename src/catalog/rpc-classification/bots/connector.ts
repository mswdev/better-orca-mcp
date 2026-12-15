import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the connector methods (`connector`): a bot acting, replying and reacting in Slack, Linear and GitHub through Orca Cloud, and the owner's Slack thread mirror. */
export const RPC_CONNECTOR_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:connector.act", "destructive", {
    reason:
      "Acts as a bot in Slack, Linear or GitHub through Orca Cloud: reads, finds and lists, and also posts, edits, reacts, pins, makes issues, canvases and lists, changes issue fields, joins channels, and with `delete` deletes one of the bot's messages, or with `scheduled` and `cancel` deletes a scheduled post, neither of which can be restored. A `read` with `download` returns the file's link with a bearer ticket that fetches it, and an `attach` with `upload` returns the address the caller sends the file's bytes to. `sessionId` can name any bot's chat: Orca acts as that chat's bot, and checks the caller against the chat only to say whom a post acts for.",
    source: rpcSource(
      "connector-act.ts:309",
      "src/shared/connector-action-contract.ts:21-133",
      "src/main/runtime/rpc/methods/connector-act.ts:117-309",
      "src/cli/slack/slack-action-files.ts:163-205",
      "src/cli/slack/slack.ts:110-125",
    ),
  }),
  entry("rpc:connector.leaveThread", "write", {
    reason:
      "`sessionId` can name any chat; Orca refuses any but the calling bot chat as it verified it. That chat stops being woken in the Slack thread it answers until someone mentions it. Orca saves the mute on the thread's link, and the turn's end posts Orca's own confirmation line in the thread.",
    source: rpcSource(
      "connector-leave-thread.ts:38",
      "src/main/runtime/rpc/methods/connector-leave-thread.ts:37-175",
    ),
  }),
  entry("rpc:connector.react", "write", {
    reason:
      "Adds an emoji, as a bot, to the Slack or GitHub message that woke its chat's running turn, through the same path as `connector.act`; a reaction can be removed. `sessionId` can name any bot's chat: Orca reacts as that chat's bot.",
    source: rpcSource(
      "connector-react.ts:35",
      "src/main/runtime/rpc/methods/connector-react.ts:8-59",
      "src/main/runtime/rpc/methods/connector-act.ts:117-130",
    ),
  }),
  entry("rpc:connector.reply", "write", {
    reason:
      "Posts text, and on a pull request inline review notes, as a reply in the cloud conversation a pane or chat answers, for its current turn, through Orca Cloud; a bot posts only into the conversation its chat is bound to. A posted reply can be deleted. `paneKey` and `sessionId` can name any pane or chat: Orca posts into that one's conversation as its bot.",
    source: rpcSource(
      "connectors/connector.ts:46",
      "src/main/runtime/rpc/methods/connectors/connector.ts:45-128",
      "src/shared/rpc-contract/connectors/connector-params.ts:28-43",
    ),
  }),
  entry("rpc:connector.slackMirror.post", "destructive", {
    reason:
      "Only the owner's own Orca can call it; Orca refuses any agent's command line, the local one included. For one of the owner's messages in a bot's chat: `retry` posts a failed one to the Slack thread again, `dismiss` drops its failed post, and `delete` deletes a posted one from the thread, which cannot be restored.",
    source: rpcSource(
      "connectors/connector-slack-mirror.ts:35",
      "src/main/runtime/rpc/methods/connectors/connector-slack-mirror.ts:34-51",
      "src/main/runtime/rpc/methods/bots-caller-gates.ts:8-13",
      "src/main/external-conversations/slack-mirror.ts:167-222",
    ),
  }),
  entry("rpc:connector.slackMirror.set", "write", {
    reason:
      "Only the owner's own Orca can call it; Orca refuses any agent's command line, the local one included. Turns on or off whether the owner's next messages in a bot's chat also post to its Slack thread, and saves the choice on the chat's link.",
    source: rpcSource(
      "connectors/connector-slack-mirror.ts:25",
      "src/main/runtime/rpc/methods/connectors/connector-slack-mirror.ts:23-33",
      "src/main/runtime/rpc/methods/bots-caller-gates.ts:8-13",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:20-22",
      "src/main/external-conversations/slack-mirror.ts:224-234",
    ),
  }),
  entry("rpc:connector.slackMirror.status", "write", {
    reason:
      "Only the owner's own Orca can call it; Orca refuses any agent's command line, the local one included. Returns what Orca Cloud says of a bot chat's Slack thread, and saves on the chat's link whether the thread is blocked or Slack Connect, which decides whether the owner's later messages post there.",
    source: rpcSource(
      "connectors/connector-slack-mirror.ts:53",
      "src/main/runtime/rpc/methods/connectors/connector-slack-mirror.ts:52-61",
      "src/main/runtime/rpc/methods/bots-caller-gates.ts:8-13",
      "src/main/external-conversations/slack-mirror.ts:236-260",
      "src/main/external-conversations/slack-mirror-links.ts:100-120",
    ),
  }),
  entry("rpc:connector.wakeReplyPlace", "read", {
    reason:
      "Returns where the calling bot chat's running turn started, for a worker it starts to name. `sessionId` can name any chat; Orca answers only the calling chat as it verified it, and any other gets no place. It changes nothing.",
    source: rpcSource(
      "connectors/connector.ts:131",
      "src/main/runtime/rpc/methods/connectors/connector.ts:130-177",
      "src/main/bots/bot-wake-reply-place.ts:1-38",
    ),
  }),
];
