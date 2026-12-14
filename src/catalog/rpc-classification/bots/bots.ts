import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of bots (`bots`): Orca's long-lived agents, their chats, items and tools. */
export const RPC_BOTS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.roster", "write", {
    reason:
      "Lists the host's bots and their chats; with allComputers it also asks every paired server for its bots and remembers their answers. `callerSessionId` and `callerTerminalHandle` can name any bot's chat or terminal.",
    source: rpcSource("bots.ts:122", "src/main/bots/paired-bot-rosters.ts:39"),
  }),
];
