import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of bot items and bot groups (`bots`). */
export const RPC_BOT_ITEM_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.groups.create", "write", {
    reason: "Creates a bot group.",
    source: rpcSource("bot-groups.ts:49"),
  }),
  entry("rpc:bots.groups.delete", "destructive", {
    reason: "Deletes a bot group.",
    source: rpcSource("bot-groups.ts:162"),
  }),
  entry("rpc:bots.groups.list", "read", {
    reason: "Lists bot groups.",
    source: rpcSource("bot-groups.ts:40"),
  }),
  entry("rpc:bots.groups.newThread", "write", {
    reason: "Starts a new thread in a group.",
    source: rpcSource("bot-groups.ts:140"),
  }),
  entry("rpc:bots.groups.read", "write", {
    reason:
      "Reads a page of a group's thread. On the way it folds paired servers' answers into the room and marks that orchestration mail read, and writes a \"never started\" error onto turns whose mail never started, so it changes what other readers see.",
    source: rpcSource(
      "bot-groups.ts:86-93",
      "src/main/bots/bot-group-runtime.ts:263-272",
      "src/main/bots/bot-group-delivery.ts:298-317",
      "src/main/bots/bot-group-remote-answers.ts:72-127",
      "src/main/bots/bot-group-dead-mail-turns.ts:26-110",
    ),
  }),
  entry("rpc:bots.groups.renameThread", "write", {
    reason: "Renames a group thread.",
    source: rpcSource("bot-groups.ts:151"),
  }),
  entry("rpc:bots.groups.reorder", "write", {
    reason: "Reorders bot groups.",
    source: rpcSource("bot-groups.ts:71"),
  }),
  entry("rpc:bots.groups.send", "write", {
    reason: "Sends a message to a group's bots, whose agents then answer.",
    source: rpcSource("bot-groups.ts:110"),
  }),
  entry("rpc:bots.groups.stop", "write", {
    reason: "Stops a group's running turns.",
    source: rpcSource("bot-groups.ts:124"),
  }),
  entry("rpc:bots.groups.turnRows", "read", {
    reason: "Reads a group thread's turn rows.",
    source: rpcSource("bot-groups.ts:97"),
  }),
  entry("rpc:bots.groups.update", "destructive", {
    reason:
      "Changes a bot group. A `botIds` that leaves a current member out retires that member's place in the room for good, even mid-turn: its chat is closed, its turns in the room are revoked and their pending sends dropped, and a bot added back starts a fresh session. The history stays readable.",
    source: rpcSource(
      "bot-groups.ts:60",
      "src/main/bots/bot-group-runtime.ts:254",
      "src/main/bots/bot-group-membership.ts:74-120",
      "src/main/bots/bot-group-membership.ts:204-266",
    ),
  }),
  entry("rpc:bots.items.add", "write", {
    reason:
      "Adds a tracked item. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:44"),
  }),
  entry("rpc:bots.items.cancel", "write", {
    reason:
      "Closes an item as dropped. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:208"),
  }),
  entry("rpc:bots.items.comment", "write", {
    reason:
      "Comments on an item, mailing the bots it concerns. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:130"),
  }),
  entry("rpc:bots.items.done", "write", {
    reason:
      "Closes an item as done. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:200"),
  }),
  entry("rpc:bots.items.link", "write", {
    reason:
      "Links workers, pull requests or URLs to an item. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:216"),
  }),
  entry("rpc:bots.items.list", "read", {
    reason: "Lists a bot's items. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-items.ts:54"),
  }),
  entry("rpc:bots.items.owner.comment", "write", {
    reason: "Comments on an item as the owner and mails the bots it concerns.",
    source: rpcSource("bots-items-owner-comment.ts:21"),
  }),
  entry("rpc:bots.items.owner.list", "read", {
    reason: "Lists the owner's view of a bot's items.",
    source: rpcSource("bots-items-owner-methods.ts:52"),
  }),
  entry("rpc:bots.items.owner.mark", "write", {
    reason: "Marks an item read, cleared or unread.",
    source: rpcSource("bots-items-owner-methods.ts:271"),
  }),
  entry("rpc:bots.items.owner.opened", "write", {
    reason: "Marks a bot's items seen up to an event.",
    source: rpcSource("bots-items-owner-methods.ts:250"),
  }),
  entry("rpc:bots.items.owner.reassign", "write", {
    reason: "Reassigns an item as the owner.",
    source: rpcSource("bots-items.ts:258"),
  }),
  entry("rpc:bots.items.owner.show", "read", {
    reason: "Shows an item and a page of its events to the owner.",
    source: rpcSource("bots-items-owner-methods.ts:127"),
  }),
  entry("rpc:bots.items.owner.snooze", "write", {
    reason: "Snoozes an item.",
    source: rpcSource("bots-items-owner-methods.ts:219"),
  }),
  entry("rpc:bots.items.owner.status", "write", {
    reason: "Changes an item's status as the owner and mails the bots it concerns.",
    source: rpcSource("bots-items-owner-methods.ts:169"),
  }),
  entry("rpc:bots.items.reassign", "write", {
    reason:
      "Reassigns an item to another bot and mails it. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items.ts:214"),
  }),
  entry("rpc:bots.items.set", "write", {
    reason:
      "Changes an item's fields or status. `callerSessionId` can name any bot chat; Orca refuses one that is not the session it verified for the call.",
    source: rpcSource("bots-items-write-methods.ts:52"),
  }),
  entry("rpc:bots.items.show", "read", {
    reason: "Shows one item. `callerSessionId` can name any bot chat; the handler does not use it.",
    source: rpcSource("bots-items.ts:97"),
  }),
];
