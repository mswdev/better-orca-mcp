import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/**
 * Why a Composio read is not `read`: the first `bots.composio.*` call in a runtime's life builds
 * the Composio instance, which sends Composio the deletions owed for bots deleted earlier.
 */
const COMPOSIO_FIRST_USE =
  "The first Composio call in a runtime's life also sends Composio the deletions of sign-ins and triggers still owed for bots deleted earlier, and a read through a connected account must change nothing there.";
/** Where the first Composio call drains the owed deletions. */
const COMPOSIO_CLEANUP =
  "src/main/runtime/rpc/methods/bots-composio.ts:95-105; src/main/composio/composio-bots.ts:272-280";

/** Classification of a bot's tools: MCP servers, their sign-ins, Composio, Google setup and connectors (`bots`). */
export const RPC_BOT_TOOL_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.composio.add", "admin", {
    reason:
      "Gives a bot the Composio tool: an MCP server with a session under the saved key, which reaches every app it signs in.",
    source: rpcSource("bots-composio.ts:263", "src/main/composio/composio-bots.ts:220"),
  }),
  entry("rpc:bots.composio.app", "write", {
    reason: `Reads one Composio app with the saved key. ${COMPOSIO_FIRST_USE}`,
    source: rpcSource(
      "bots-composio.ts:220",
      "src/main/composio/composio-bots.ts:172",
      COMPOSIO_CLEANUP,
    ),
  }),
  entry("rpc:bots.composio.apps", "write", {
    reason: `Lists Composio apps with the saved key. ${COMPOSIO_FIRST_USE}`,
    source: rpcSource(
      "bots-composio.ts:213",
      "src/main/composio/composio-bots.ts:165",
      COMPOSIO_CLEANUP,
    ),
  }),
  entry("rpc:bots.composio.cancelConnect", "write", {
    reason: "Stops waiting for a Composio sign-in.",
    source: rpcSource("bots-composio.ts:245", "src/main/composio/composio-bots.ts:202"),
  }),
  entry("rpc:bots.composio.checkLimit", "write", {
    reason: "Makes one call at Composio past a held rate limit and updates the held limit.",
    source: rpcSource("bots-composio.ts:204", "src/main/composio/composio-bots.ts:161"),
  }),
  entry("rpc:bots.composio.connect", "admin", {
    reason:
      "Gives the bot the Composio tool if it has none and returns a link that signs an app account in for the bot, granting it that account.",
    source: rpcSource("bots-composio.ts:235", "src/main/composio/composio-bots.ts:191"),
  }),
  entry("rpc:bots.composio.connections", "write", {
    reason: `Lists a bot's finished app sign-ins at Composio. ${COMPOSIO_FIRST_USE}`,
    source: rpcSource(
      "bots-composio.ts:226",
      "src/main/composio/composio-bots.ts:176",
      COMPOSIO_CLEANUP,
    ),
  }),
  entry("rpc:bots.composio.declineKey", "write", {
    reason: "Records that the owner declined to add a key on a setup card.",
    source: rpcSource("bots-composio.ts:308"),
  }),
  entry("rpc:bots.composio.disconnect", "destructive", {
    reason: "Signs one of the bot's app accounts out at Composio.",
    source: rpcSource("bots-composio.ts:254", "src/main/composio/composio-bots.ts:207"),
  }),
  entry("rpc:bots.composio.events", "write", {
    reason:
      "Narrows a bot's webhook automation to the bot's own Composio events and posts an events setup card. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-composio-events.ts:26"),
  }),
  entry("rpc:bots.composio.eventsByHand", "exec", {
    reason:
      "Creates an ingress webhook for events set up by hand, whose calls run the bot; owner only.",
    source: rpcSource("bots-composio-events.ts:91"),
  }),
  entry("rpc:bots.composio.eventsStatus", "write", {
    reason:
      "Reads a Composio trigger's setup state; when the bot's hook is saved under another project's label, it relabels the stored hook.",
    source: rpcSource(
      "bots-composio-events.ts:56-62",
      "src/main/composio/composio-events.ts:94-104,120-142",
    ),
  }),
  entry("rpc:bots.composio.key", "write", {
    reason: `Reads the Composio key's state and its last four characters, never the whole key. ${COMPOSIO_FIRST_USE}`,
    source: rpcSource(
      "bots-composio.ts:177",
      "src/main/composio/composio-key-access.ts:37-39",
      COMPOSIO_CLEANUP,
    ),
  }),
  entry("rpc:bots.composio.remove", "destructive", {
    reason:
      "Removes the Composio tool from a bot as tools.remove does: its saved values go, and the agent CLI's sign-in for it is signed out.",
    source: rpcSource(
      "bots-composio.ts:272",
      "src/main/composio/composio-bots.ts:247",
      "src/main/bots/bot-tools-removal.ts:55",
    ),
  }),
  entry("rpc:bots.composio.removeKey", "destructive", {
    reason:
      "Takes the Composio tool off every bot and forgets the key; alsoEvents turns their event triggers off.",
    source: rpcSource("bots-composio.ts:186", "src/main/composio/composio-bots.ts:115"),
  }),
  entry("rpc:bots.composio.setKey", "admin", {
    reason: "Saves the Composio API key the bots' tools use; owner only.",
    source: rpcSource("bots-composio.ts:160", "src/main/composio/composio-bots.ts:92"),
  }),
  entry("rpc:bots.composio.setUpEvents", "admin", {
    reason:
      "Sets up a Composio trigger that sends an app's events to the bot's webhook and gives the webhook a new secret; owner only.",
    source: rpcSource("bots-composio-events.ts:66"),
  }),
  entry("rpc:bots.composio.setup", "write", {
    reason:
      "Records the caller's chat as the setup Home and posts a Composio setup card. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-composio.ts:293"),
  }),
  entry("rpc:bots.composio.startSetup", "write", {
    reason:
      "Records the owner's chat as the bot's Composio setup Home and posts the setup card there; owner only.",
    source: rpcSource("bots-composio.ts:281", "bots-setup-home.ts:97"),
  }),
  entry("rpc:bots.composio.status", "write", {
    reason: `Reads whether the Composio key is set, the held rate limit and whether the bot has the tool. ${COMPOSIO_FIRST_USE}`,
    source: rpcSource(
      "bots-composio.ts:151",
      "src/main/composio/composio-bots.ts:81",
      COMPOSIO_CLEANUP,
    ),
  }),
  entry("rpc:bots.connector.offer", "write", {
    reason:
      "Posts a sign-in or connector card in the calling bot's chat. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-connector-offer.ts:133"),
  }),
  entry("rpc:bots.connectors", "read", {
    reason:
      "Lists what the calling bot's connectors reach, asking the Orca cloud as that bot. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-connectors.ts:38"),
  }),
  entry("rpc:bots.googleSetup.answer", "write", {
    reason: "Answers a Google setup card.",
    source: rpcSource("bots-google-setup.ts:262"),
  }),
  entry("rpc:bots.googleSetup.importHostKey", "admin", {
    reason:
      "Imports the Google OAuth client key the setup downloaded into the bot's downloads folder, a credential; owner only.",
    source: rpcSource(
      "bots-google-setup-saved-key.ts:15",
      "src/main/google/google-setup-saved-key.ts:93-117",
    ),
  }),
  entry("rpc:bots.googleSetup.read", "write", {
    reason:
      "Reads a bot's Google setup run and what blocks it; when Google already finished a running setup outside Orca, it marks the run done and writes the setup cards into the bot's chat. `callerSessionId` can name any bot's chat.",
    source: rpcSource(
      "bots-google-setup.ts:66-93,216-222",
      "src/main/google/google-setup-finished-outside.ts:81-100",
    ),
  }),
  entry("rpc:bots.googleSetup.start", "write", {
    reason: "Starts or rejoins a bot's Google setup run and writes its cards.",
    source: rpcSource("bots-google-setup.ts:279"),
  }),
  entry("rpc:bots.googleSetup.write", "write", {
    reason:
      "Changes a bot's Google setup run and rewrites its setup cards in the chat. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-google-setup.ts:226"),
  }),
  entry("rpc:bots.tools.add", "exec", {
    reason:
      "Adds an MCP server to a bot: a command the bot's agent starts, or an address it calls. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:201"),
  }),
  entry("rpc:bots.tools.cancelProblems", "write", {
    reason: "Stops a bot's running tool health checks. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:192"),
  }),
  entry("rpc:bots.tools.connect", "admin", {
    reason:
      "Starts signing a tool's account in for the bot. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:276"),
  }),
  entry("rpc:bots.tools.context", "read", {
    reason:
      "Returns a bot's tools folder, the platform and the agent. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:232"),
  }),
  entry("rpc:bots.tools.details", "admin", {
    reason:
      "Returns one tool's saved address or command and arguments unmasked (header and env values masked); an address or argument can carry a key. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:241", "src/main/bots/bot-tool-details.ts:27"),
  }),
  entry("rpc:bots.tools.finishSignIn", "admin", {
    reason:
      "Finishes a tool's sign-in with the pasted redirect address, which carries the authorization code. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:288"),
  }),
  entry("rpc:bots.tools.list", "admin", {
    reason:
      "Lists a bot's own and inherited tools; each own tool's detail is its saved server address or full command line, unmasked, and an address or argument can carry a key. Reading moves saved values an older Orca left into the credential store, as every read of the file does; no caller value chooses them. `callerSessionId` can name any bot's chat.",
    source: rpcSource(
      "bots-tools.ts:156",
      "src/main/bots/bot-tools-file.ts:309",
      "src/shared/bot-tools.ts:214",
      "src/main/bots/bot-tools-file.ts:182",
    ),
  }),
  entry("rpc:bots.tools.problems", "exec", {
    reason:
      "Health-checks a bot's tools, which starts each stdio tool's command (remote scope checks only URL servers). A problem's detail is the CLI's or the server's own output text, to which Orca adds no saved address, so the answer stays below `admin`. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:172", "src/main/bots/bot-tools-host.ts:121"),
  }),
  entry("rpc:bots.tools.remove", "destructive", {
    reason:
      "Removes a tool from a bot and forgets its sign-ins. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:264"),
  }),
  entry("rpc:bots.tools.setHostMcpServers", "admin", {
    reason:
      "Lets a bot's sessions take the host's own MCP servers, or stops it. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools-host-mcp.ts:16"),
  }),
  entry("rpc:bots.tools.signIn.cancel", "write", {
    reason:
      "Cancels a tool sign-in. Its answer can still be the waiting view with the sign-in's authorization address, but this call ends that sign-in, so the address no longer completes one. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools-owned-sign-in.ts:99"),
  }),
  entry("rpc:bots.tools.signIn.finish", "admin", {
    reason:
      "Finishes a tool sign-in with the returned query, which carries the authorization code. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools-owned-sign-in.ts:89"),
  }),
  entry("rpc:bots.tools.signIn.start", "admin", {
    reason: "Starts an OAuth sign-in for a bot tool. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools-owned-sign-in.ts:52"),
  }),
  entry("rpc:bots.tools.signIn.wait", "admin", {
    reason:
      "Waits for a tool sign-in and answers its authorization address while it waits; whoever opens that address can finish the sign-in with an account of their own. Every client of this server is the same caller to Orca, so a sign-in keyed to the caller does not keep it from a client that did not start it. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools-owned-sign-in.ts:76", "src/shared/bot-tool-sign-in.ts:57-72"),
  }),
  entry("rpc:bots.tools.signInStatus", "read", {
    reason: "Reads a tool's sign-in state. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:307"),
  }),
  entry("rpc:bots.tools.update", "destructive", {
    reason:
      "Changes a tool's command, address or saved values; a new address drops the tool's stored sign-in, which only a person can redo, and new header or environment values replace the saved ones. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-tools.ts:251", "src/main/bots/bot-tools-file.ts:93"),
  }),
];
