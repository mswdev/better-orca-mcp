import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's long-lived agents, their chats, memory and runs (`bots`). */
export const RPC_BOTS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.activity", "write", {
    reason:
      "Reads a bot's activity. To list the agents it handed to paired computers it asks each of them, and drops from the bot's saved record the handed workspaces an answer shows have moved away.",
    source: rpcSource(
      "bots.ts:236-243",
      "src/main/bots/bot-activity-host.ts:122-160,203,311-316",
      "src/main/bots/bot-paired-handed-agents.ts:77-140",
    ),
  }),
  entry("rpc:bots.agentChoices", "read", {
    reason:
      "Lists the agents a bot can use on this host, from the host's installed-agent detection, which never wakes WSL.",
    source: rpcSource("bots-agent-choices.ts:135"),
  }),
  entry("rpc:bots.avatar.read", "write", {
    reason:
      "Reads a bot's avatar image, or with `catalogRevision` its generation revision; when the bot's home file holds a newer picture than the profile, that read saves the bot record and tells every client the bots changed.",
    source: rpcSource("bots.ts:208-215", "src/main/bots/bot-controller.ts:101-127"),
  }),
  entry("rpc:bots.avatar.slackIcon.upload", "write", {
    reason: "Stores a Slack icon for a bot.",
    source: rpcSource("bots.ts:224"),
  }),
  entry("rpc:bots.avatar.slackIcon.wanted", "read", {
    reason: "Says whether a bot wants a Slack icon for a look, from its kept icons.",
    source: rpcSource("bots.ts:218", "src/main/bots/bot-slack-icon-store.ts:212"),
  }),
  entry("rpc:bots.avatar.upload", "write", {
    reason: "Stores a bot's avatar image.",
    source: rpcSource("bots.ts:195"),
  }),
  entry("rpc:bots.chat.open", "exec", {
    reason:
      "Opens or creates a bot's Home chat and, for the owner, retries a silent first kickoff by sending to the bot.",
    source: rpcSource("bots-kickoff.ts:54"),
  }),
  entry("rpc:bots.chat.reset", "destructive", {
    reason:
      "Starts a new Home chat for a bot (a caller bot's own when none is named); the old conversation stops, and the requests it never read are dropped and cannot be brought back. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots.ts:254", "src/main/bots/bot-chat-session.ts:148"),
  }),
  entry("rpc:bots.chatTree", "write", {
    reason:
      "Reads a bot's chat tree. The full read, without `chatId`, lists the agents the bot handed to paired computers as `bots.activity` does, and drops from the bot's saved record the handed workspaces that have moved away.",
    source: rpcSource(
      "bots-chat-tree.ts:62",
      "src/main/bots/bot-chat-tree-host.ts:148-237",
      "src/main/bots/bot-paired-handed-agents.ts:77-140",
    ),
  }),
  entry("rpc:bots.chats", "read", {
    reason: "Lists a bot's chats. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-chats.ts:57"),
  }),
  entry("rpc:bots.chats.open", "write", {
    reason:
      "Opens a bot chat's tab and can move the host window to it. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-chats.ts:111"),
  }),
  entry("rpc:bots.chats.own", "read", {
    reason: "Reads bots' own work.",
    source: rpcSource("bots-chat-tree.ts:84"),
  }),
  entry("rpc:bots.chats.search", "write", {
    reason:
      "Searches a bot's chats over the full chat-tree read, which drops from the bot's saved record the handed workspaces that have moved away, as `bots.chatTree` does.",
    source: rpcSource(
      "bots-chat-tree.ts:100-117",
      "src/main/bots/bot-chat-search-host.ts:264-268",
      "src/main/bots/bot-paired-handed-agents.ts:77-140",
    ),
  }),
  entry("rpc:bots.chats.seen", "write", {
    reason: "Marks bot threads seen.",
    source: rpcSource("bots-chats.ts:86"),
  }),
  entry("rpc:bots.chats.unseen", "read", {
    reason: "Returns an empty map (kept for old clients).",
    source: rpcSource("bots-chats.ts:78"),
  }),
  entry("rpc:bots.create", "exec", {
    reason:
      "Creates a bot (blank, from a template, a share or an offer) and sends its first message, which starts its agent.",
    source: rpcSource("bots-create.ts:14"),
  }),
  entry("rpc:bots.delete", "destructive", {
    reason: "Deletes a bot, its tools, links, unread requests and orchestration records.",
    source: rpcSource("bots.ts:247", "bots-delete-cleanup.ts:136"),
  }),
  entry("rpc:bots.import.done", "write", {
    reason:
      "Posts an import summary card in the caller's chat. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-import.ts:87"),
  }),
  entry("rpc:bots.import.plan", "write", {
    reason:
      "Posts an import plan card in the caller's chat. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-import.ts:69"),
  }),
  entry("rpc:bots.import.sources", "read", {
    reason: "Lists other apps' bots found on the runtime's machine.",
    source: rpcSource("bots-import.ts:54"),
  }),
  entry("rpc:bots.kickoff.retry", "write", {
    reason: "Sends a new bot its first-run message again when its first turn ended without a word.",
    source: rpcSource("bots-kickoff.ts:84"),
  }),
  entry("rpc:bots.list", "read", {
    reason:
      "Lists the bots, whether bots are on, their waits and what needs the owner; bot records carry secret names only, no values.",
    source: rpcSource(
      "bots.ts:69",
      "src/shared/bots/bot-record-schemas.ts:219",
      "bots-list-facts.ts:46",
    ),
  }),
  entry("rpc:bots.lookAround.lookNow", "exec", {
    reason: "Runs a bot's Look around now, which starts its agent.",
    source: rpcSource("bots-look-around.ts:149", "src/main/bots/bot-look-around-runner.ts:164"),
  }),
  entry("rpc:bots.lookAround.set", "exec", {
    reason:
      "Turns on or changes a bot's scheduled Look around runs, which start its agent. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-look-around.ts:187"),
  }),
  entry("rpc:bots.memory.edit", "write", {
    reason: "Adds or changes a fact in a bot's memory file.",
    source: rpcSource("bots-memory.ts:67"),
  }),
  entry("rpc:bots.memory.forget", "destructive", {
    reason:
      "Removes a fact from a bot's memory file. The memory history can put it back only while it keeps the row, at most 1,000 a bot, and a line that looks secret is kept redacted and cannot be undone. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-memory.ts:49", "src/main/bots/bot-memory-history.ts:26,113"),
  }),
  entry("rpc:bots.memory.history", "read", {
    reason: "Lists a bot's memory changes.",
    source: rpcSource("bots-memory.ts:102"),
  }),
  entry("rpc:bots.memory.undo", "write", {
    reason: "Undoes a memory change from the history.",
    source: rpcSource("bots-memory.ts:120"),
  }),
  entry("rpc:bots.request.outcome", "read", {
    reason: "Reads the outcome of a bot request card from the orchestration store.",
    source: rpcSource("bots-request-outcome.ts:10"),
  }),
  entry("rpc:bots.roster", "write", {
    reason:
      "Lists the host's bots and their chats; with allComputers it also asks every paired server for its bots and remembers their answers. `callerSessionId` and `callerTerminalHandle` can name any bot's chat or terminal.",
    source: rpcSource("bots.ts:122", "src/main/bots/paired-bot-rosters.ts:39"),
  }),
  entry("rpc:bots.sendRunAgain", "write", {
    reason: "Sends a bot run's message again to its chat; owner only.",
    source: rpcSource("bots-run-send-again.ts:97"),
  }),
  entry("rpc:bots.session.start", "exec", {
    reason: "Starts a new chat with a bot, which launches its agent.",
    source: rpcSource("bots.ts:262"),
  }),
  entry("rpc:bots.skillProjects.scan", "read", {
    reason: "Lists the skills in recorded repositories and in a bot's home folder.",
    source: rpcSource("bots.ts:180"),
  }),
  entry("rpc:bots.suggest", "write", {
    reason: "Adds a suggestion for the owner. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-look-around.ts:91"),
  }),
  entry("rpc:bots.suggestions.dismiss", "write", {
    reason: "Dismisses a suggestion.",
    source: rpcSource("bots-look-around.ts:132"),
  }),
  entry("rpc:bots.suggestions.start", "write", {
    reason: "Marks a suggestion started.",
    source: rpcSource("bots-look-around.ts:114"),
  }),
  entry("rpc:bots.takeOver", "exec", {
    reason:
      "Hands a chat's workspace to a bot, sending to its Home or starting a new bot session; owner only.",
    source: rpcSource("bots-take-over.ts:23"),
  }),
  entry("rpc:bots.templates.suggest", "read", {
    reason:
      "At the pinned release it only returns a fixed error saying bot suggestions were removed; it reads and changes nothing.",
    source: rpcSource("bots-templates.ts:7-15"),
  }),
  entry("rpc:bots.tidyUp.get", "read", {
    reason: "Reads a bot's memory tidy-up state.",
    source: rpcSource("bots-tidy-up.ts:61"),
  }),
  entry("rpc:bots.tidyUp.now", "exec", {
    reason: "Runs a bot's memory tidy-up now, an agent run over its memory.",
    source: rpcSource("bots-tidy-up.ts:68"),
  }),
  entry("rpc:bots.tidyUp.undo", "write", {
    reason: "Undoes a tidy-up's memory change from the history.",
    source: rpcSource("bots-tidy-up.ts:82"),
  }),
  entry("rpc:bots.upNext.seen", "write", {
    reason: "Marks Up next seen.",
    source: rpcSource("bots-look-around.ts:173"),
  }),
  entry("rpc:bots.upNext.unseen", "read", {
    reason: "Counts each bot's unseen Up next entries.",
    source: rpcSource("bots-look-around.ts:163"),
  }),
  entry("rpc:bots.update", "admin", {
    reason:
      "Changes a bot, including who can ask it, its agent permission mode, its project and the project secrets it may use; Orca keeps those to the owner, and a paired device that does not claim to be an agent passes as the owner.",
    source: rpcSource(
      "bots.ts:173",
      "bots-update.ts:19-32",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:39",
    ),
  }),
  entry("rpc:bots.work.forget", "write", {
    reason:
      "Forgets a conversation's work so its next request starts a new worker. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-work.ts:44"),
  }),
  entry("rpc:bots.work.list", "write", {
    reason:
      "Lists the workers a bot started, and closes in the store the rows whose worker is proven gone. `callerSessionId` can name any bot's chat.",
    source: rpcSource("bots-work.ts:33-40", "src/main/bots/bot-work-record.ts:88-97,137-170"),
  }),
];
