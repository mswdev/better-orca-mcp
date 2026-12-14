import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of sharing bots: share links, team shares, access requests and offers (`bots`). */
export const RPC_BOT_SHARING_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.access.decide", "admin", {
    reason: "Grants or refuses a person's request for access to a bot; owner only.",
    source: rpcSource("bots-access.ts:27"),
  }),
  entry("rpc:bots.access.list", "read", {
    reason: "Lists the access requests waiting for the owner, from the host's store.",
    source: rpcSource("bots-access.ts:16"),
  }),
  entry("rpc:bots.access.redeem", "admin", {
    reason: "Redeems an access link's token at the Orca cloud for a bot here.",
    source: rpcSource("bots-access.ts:47", "src/main/bots/bot-access-host.ts:195"),
  }),
  entry("rpc:bots.createOffer", "write", {
    reason:
      "Posts a card proposing a new bot for the owner to accept; `on` names a saved paired server, which it asks whether the name is free. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-create-offer.ts:205", "bots-create-offer.ts:67"),
  }),
  entry("rpc:bots.offer.abandon", "write", {
    reason: "Abandons an offer reservation.",
    source: rpcSource("bots-remote-offers.ts:140"),
  }),
  entry("rpc:bots.offer.answer", "write", {
    reason: "Answers an offer card in a bot's chat; owner only.",
    source: rpcSource("bots-offer-answer.ts:51"),
  }),
  entry("rpc:bots.offer.create", "exec", {
    reason:
      "Creates the offered bot here from a reservation and sends its first message, which starts its agent; owner only.",
    source: rpcSource("bots-remote-offers.ts:93"),
  }),
  entry("rpc:bots.offer.lookup", "write", {
    reason:
      "Looks up an offer reservation and, when its bot was made, sends the bot's first message.",
    source: rpcSource("bots-remote-offers.ts:130"),
  }),
  entry("rpc:bots.offer.reservation", "read", {
    reason: "Reads an offer's reservation.",
    source: rpcSource("bots-remote-offers.ts:66"),
  }),
  entry("rpc:bots.offer.reserve", "write", {
    reason: "Reserves a bot offer for another Orca installation; owner only.",
    source: rpcSource("bots-remote-offers.ts:45"),
  }),
  entry("rpc:bots.offer.settle", "write", {
    reason: "Settles an offer reservation with its receipt.",
    source: rpcSource("bots-remote-offers.ts:76"),
  }),
  entry("rpc:bots.share.prepare", "write", {
    reason: "Prepares a share of a bot: picks its files and skills into a candidate to review.",
    source: rpcSource("bots-share.ts:40"),
  }),
  entry("rpc:bots.share.publish", "destructive", {
    reason:
      "Publishes the prepared bot to the Orca cloud as a link anyone holding it can open; what was sent cannot be recalled.",
    source: rpcSource("bots-share.ts:57"),
  }),
  entry("rpc:bots.share.review", "write", {
    reason:
      "Downloads a received bot share from the Orca cloud, unpacks it into a temporary folder on the host to build a review, and keeps the review for Create.",
    source: rpcSource("bots-share-receive.ts:9", "src/main/bots/sharing/bot-share-service.ts:114"),
  }),
  entry("rpc:bots.share.status", "read", {
    reason: "Reads a bot's share state.",
    source: rpcSource("bots-share.ts:91"),
  }),
  entry("rpc:bots.share.stop", "write", {
    reason: "Stops a bot's share link.",
    source: rpcSource("bots-share.ts:81"),
  }),
  entry("rpc:bots.share.view", "read", {
    reason: "Shows the files of a prepared share.",
    source: rpcSource("bots-share.ts:70"),
  }),
  entry("rpc:bots.teamShares.add", "admin", {
    reason: "Gives named people access to a bot and emails them the invite; owner only.",
    source: rpcSource("bots-team-shares.ts:57"),
  }),
  entry("rpc:bots.teamShares.remove", "admin", {
    reason:
      "Takes a person's access to a bot away, pauses their automations, and ends the terminals of teammate workspaces that lost access on this host.",
    source: rpcSource(
      "bots-team-shares.ts:112",
      "src/main/runtime/session-tabs/person/teammate-workspace-frame.ts:180",
    ),
  }),
  entry("rpc:bots.teamShares.resend", "write", {
    reason: "Emails a team share's invite again.",
    source: rpcSource("bots-team-shares.ts:84"),
  }),
];
