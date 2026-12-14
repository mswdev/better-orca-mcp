import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of sharing bots: share links, team shares, access requests and offers (`bots`). */
export const RPC_BOT_SHARING_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.access.decide", "admin", {
    reason: "Grants or refuses a person's request for access to a bot; owner only.",
    source: rpcSource("bots-access.ts:27"),
  }),
  entry("rpc:bots.access.list", "admin", {
    reason:
      "Lists the access requests waiting for the owner. When the host's watch has no answer yet, or bots are off, it asks Orca Cloud, adds each person whose request was granted to that bot's members, records the requests it announced and notifies the owner. Applying a grant changes who may use a bot, as `bots.access.decide` and `redeem` do.",
    source: rpcSource(
      "bots-access.ts:16-24",
      "src/main/bots/bot-access-request-watch.ts:160-199,225-238",
      "src/main/bots/bot-access-host.ts:57-72,155-185",
    ),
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
  entry("rpc:bots.offer.abandon", "destructive", {
    reason:
      "Abandons an offer reservation. While the bot it made here is still pending, that bot is deleted with its home folder, its automations and its group places; owner only. A new reservation can make the bot again, but not what its folder held.",
    source: rpcSource(
      "bots-remote-offers.ts:140",
      "src/main/bots/bot-remote-offer-creation.ts:47-60",
      "src/main/bots/bot-controller.ts:166,322-334",
    ),
  }),
  entry("rpc:bots.offer.answer", "write", {
    reason:
      "Answers an offer card in a bot's chat, as the owner; owner only. `sessionId` can name any of the bot's chats to send the answer into.",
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
      "Downloads a received bot share from the Orca cloud and unpacks it to build a review, which it keeps for Create. It stays a write because all three hold: it unpacks only into a temporary folder Orca makes under its own data folder; each entry must be a plain file whose name is relative, has no `..` and matches the manifest, and is opened only if nothing is there; and the archive comes from the address the Orca cloud's grant gives, which must be on Orca's fixed download host, over https in a packaged build.",
    source: rpcSource(
      "bots-share-receive.ts:9",
      "src/main/bots/sharing/bot-share-receive.ts:64",
      "src/main/backend/shared-runtime-construction.ts:152",
      "src/main/bots/sharing/bot-package-transport.ts:111",
      "src/shared/skills/packages/skill-package-manifest.ts:57",
      "src/main/skills/package-archive/skill-package-tar.ts:180",
      "src/main/skills/bundle-archive/skill-bundle-extraction.ts:83",
      "src/main/skills/runtime-transfer/skill-client-mediated-transfer.ts:20",
    ),
  }),
  entry("rpc:bots.share.status", "admin", {
    reason:
      "Returns every live link the owner has made for bots, from the Orca cloud, each with its `url`, which anyone holding it can open; with `botId`, that bot's link also carries when its version was published. A share link is a credential, so this is not read.",
    source: rpcSource(
      "bots-share.ts:90-100",
      "src/main/bots/sharing/bot-share-service.ts:170-200",
      "src/shared/bots/bot-share-status.ts:9-24",
    ),
  }),
  entry("rpc:bots.share.stop", "destructive", {
    reason:
      "Revokes a bot's live share link at Orca Cloud: everyone holding the link loses access at once, and the bot's stored picks for it are forgotten. Like `artifacts.unshare`.",
    source: rpcSource("bots-share.ts:81-87", "src/main/bots/sharing/bot-share-service.ts:294-303"),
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
