import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const ASK_METHODS = "paired-server-asks/paired-server-asks-methods.ts";

/** Where a choice about a paired server is written, and the server is then reached. */
const DECISIONS =
  "src/main/runtime/orchestration/federation/paired-server-asks/paired-server-ask-decisions.ts:40-129";

/** Who may change a paired server's access. */
const PERSON_ONLY =
  "Orca answers only a person: the desktop app, a phone, or a paired window that says it is one; the orca command line never is.";

/** Classification of asks from paired servers (`pairedServerAsks`): whether agents on servers this computer is paired to may message agents here. */
export const RPC_PAIRED_SERVER_ASK_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:pairedServerAsks.decide", "admin", {
    reason: `${PERSON_ONLY} Answers a paired server's prompt by \`messageId\`: allowing lets that server's agents message agents here from then on and delivers every ask waiting behind the prompt; not now declines them and every later one; once delivers that one message. Orca then starts the mail relay to that server.`,
    source: rpcSource(
      `${ASK_METHODS}:29-38,141-152`,
      DECISIONS,
      "src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:11-24",
    ),
  }),
  entry("rpc:pairedServerAsks.list", "read", {
    reason:
      "Lists the prompts waiting for a person, one per paired server whose agents asked to message agents here, with the bot each names, limited to `botId` when given. It carries no text the server wrote.",
    source: rpcSource(`${ASK_METHODS}:96-140`),
  }),
  entry("rpc:pairedServerAsks.servers", "read", {
    reason:
      "Lists the servers this computer is paired to, each with its key, platform and access switch, and whether its Orca can send asks. For a server whose support is not yet known, Orca reads that server's status in the background, with this computer's pairing; nothing changes there.",
    source: rpcSource(
      `${ASK_METHODS}:59-94,153-161`,
      "src/main/runtime/orchestration/federation/paired-server-asks/paired-server-asks-pull.ts:86-115",
    ),
  }),
  entry("rpc:pairedServerAsks.setServerAccess", "admin", {
    reason: `${PERSON_ONLY} Turns on or off whether the agents of the paired server \`environmentId\` names may message agents here; on delivers the asks waiting behind its prompt, off declines them and every later one. Orca then starts the mail relay to that server.`,
    source: rpcSource(
      `${ASK_METHODS}:29-38,162-189`,
      DECISIONS,
      "src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:11-24",
    ),
  }),
];
