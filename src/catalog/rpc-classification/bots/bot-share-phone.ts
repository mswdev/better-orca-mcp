import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const PHONE_METHODS = "bots-share-phone.ts";

/** Who may call the agent host's methods. */
const SHARE_COMPUTER =
  "Orca requires pairing administration and answers only a teammate's computer paired to this host for a shared agent, while team sharing is on.";

/** Who may call the teammate computer's methods. */
const OWN_PHONE =
  "Orca requires pairing administration and answers only a phone paired to this computer itself, while team sharing is on.";

/** Classification of a teammate's phone and a shared agent (`botShare`, `sharedBots`): the agent's host giving a teammate's phone its own key, and the teammate's computer passing its phone the agents shared with its account. */
export const RPC_BOT_SHARE_PHONE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:botShare.provisionPhone", "admin", {
    reason: `${SHARE_COMPUTER} Registers a new phone under the calling computer, with the phone's own device key, and returns its device id and an offer sealed to it that pairs it to this host.`,
    source: rpcSource(`${PHONE_METHODS}:20-34,54-67`),
  }),
  entry("rpc:botShare.revokePhone", "destructive", {
    reason: `${SHARE_COMPUTER} Ends the phone \`deviceId\` that the calling computer asked for, and no other: its relay credential is revoked, its record removed and its connections closed; only provisioning it again restores it.`,
    source: rpcSource(
      `${PHONE_METHODS}:20-34,68-80`,
      "src/main/runtime/rpc/server/runtime-rpc-bot-share-devices.ts:27-60",
    ),
  }),
  entry("rpc:sharedBots.phone.accept", "admin", {
    reason: `${OWN_PHONE} Accepts, as this computer's account, an agent \`shareId\` offered to it, so the account gains the shared agent.`,
    source: rpcSource(`${PHONE_METHODS}:36-52,94-105`),
  }),
  entry("rpc:sharedBots.phone.decline", "admin", {
    reason: `${OWN_PHONE} Declines, as this computer's account, an agent \`shareId\` offered to it.`,
    source: rpcSource(`${PHONE_METHODS}:36-52,94-105`),
  }),
  entry("rpc:sharedBots.phone.list", "admin", {
    reason: `${OWN_PHONE} Lists the agents shared with this computer's account and the offers waiting, without the sealed offers that pair a phone.`,
    source: rpcSource(`${PHONE_METHODS}:36-52,85-93`),
  }),
  entry("rpc:sharedBots.phone.provision", "admin", {
    reason: `${OWN_PHONE} Asks the shared agent's host for a key for the calling phone and returns its grant, with the host's offer sealed to the phone, which pairs it to that host.`,
    source: rpcSource(
      `${PHONE_METHODS}:36-52,106-117`,
      "src/shared/bots/bot-share-phone.ts:102-120",
    ),
  }),
];
