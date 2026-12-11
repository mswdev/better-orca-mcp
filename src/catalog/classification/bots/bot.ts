import { type ClassificationEntry, entry, self } from "../../classification-row.js";

/** Classification of `orca bot`, one row per command path and alias. */
export const BOT_ROWS: readonly ClassificationEntry[] = [
  entry("cli:bot chats", "read", {
    reason: "Lists a bot's chats (bots.chats).",
    source: "src/cli/specs/bot.ts:53; src/cli/bots/bot.ts",
  }),
  entry("cli:bot chats open", "write", {
    reason: "Opens one of a bot's chats in its tab bar (bots.chats.open).",
    source: "src/cli/specs/bot.ts:66; src/cli/bots/bot.ts",
  }),
  entry("cli:bot composio events", "write", {
    reason:
      "Posts a card in the bot's chat that offers to route a trigger's events to a webhook (bots.composio.events).",
    source: "src/cli/specs/bot-composio.ts:17; src/cli/bots/bot-composio.ts",
  }),
  entry("cli:bot composio setup", "write", {
    reason:
      "Posts the next Composio setup card in the bot's chat; the owner enters any key (bots.composio.setup).",
    source: "src/cli/specs/bot-composio.ts:6; src/cli/bots/bot-composio.ts",
  }),
  entry("cli:bot connectors", "write", {
    reason:
      "Shows which tools a bot uses; --offer posts a sign-in card in its chat (bots.connectors, bots.connector.offer).",
    source: "src/cli/specs/bot.ts:141; src/cli/bots/bot-connectors.ts",
  }),
  entry("cli:bot create", "write", {
    reason: "Proposes a new bot as a card; the owner creates it by accepting (bots.createOffer).",
    source: "src/cli/specs/bot.ts:14; src/cli/bots/bot-create.ts",
  }),
  entry("cli:bot google-setup answer", "write", {
    reason: "Records what the person typed on a setup card (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:69; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup done", "write", {
    reason: "Finishes the setup record once the owner signed in (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:81; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup fail", "write", {
    reason: "Ends the setup record with a reason (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:90; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup need-user", "write", {
    reason: "Hands a setup step to the person (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:48; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup set", "write", {
    reason:
      "Records setup answers such as the account kind and project id (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:59; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup show", "read", {
    reason: "Shows the bot's Google setup progress (bots.googleSetup.read).",
    source: "src/cli/specs/bot-google-setup.ts:11; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup start", "write", {
    reason: "Starts or resumes the bot's Google setup record (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:22; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot google-setup step", "write", {
    reason: "Marks a setup step's state (bots.googleSetup.write).",
    source: "src/cli/specs/bot-google-setup.ts:35; src/cli/bots/bot-google-setup.ts",
  }),
  entry("cli:bot import done", "write", {
    reason: "Posts an import summary card in the bot's chat (bots.import.done).",
    source: "src/cli/specs/bot.ts:184; src/cli/bots/bot-import.ts",
  }),
  entry("cli:bot import plan", "write", {
    reason: "Posts an import plan card in the bot's chat (bots.import.plan).",
    source: "src/cli/specs/bot.ts:173; src/cli/bots/bot-import.ts",
  }),
  self("cli:bot import read", {
    reason:
      "Reads a caller-named file on the machine running the CLI and calls no runtime, so it never acts on the named target.",
    source: "src/cli/specs/bot.ts:161; src/cli/bots/bot-import.ts; src/cli/bots/bot-import.ts:32",
  }),
  entry("cli:bot import sources", "read", {
    reason: "Lists other apps' bots found on the runtime's machine (bots.import.sources).",
    source: "src/cli/specs/bot.ts:154; src/cli/bots/bot-import.ts",
  }),
  entry("cli:bot item add", "write", {
    reason: "Hidden: adds a tracked item (bots.items.add).",
    source: "src/cli/specs/bot-items.ts:16; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item cancel", "write", {
    reason: "Hidden: closes an item as dropped (bots.items.cancel).",
    source: "src/cli/specs/bot-items.ts:111; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item comment", "write", {
    reason: "Hidden: comments on an item (bots.items.comment).",
    source: "src/cli/specs/bot-items.ts:84; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item done", "write", {
    reason: "Hidden: closes an item as done (bots.items.done).",
    source: "src/cli/specs/bot-items.ts:98; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item link", "write", {
    reason: "Hidden: links workers, PRs or URLs to an item (bots.items.link).",
    source: "src/cli/specs/bot-items.ts:124; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item list", "read", {
    reason: "Hidden: lists a bot's items (bots.items.list).",
    source: "src/cli/specs/bot-items.ts:151; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item reassign", "write", {
    reason: "Hidden: reassigns an item (bots.items.reassign).",
    source: "src/cli/specs/bot-items.ts:138; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item set", "write", {
    reason: "Hidden: changes an item's fields or status (bots.items.set).",
    source: "src/cli/specs/bot-items.ts:42; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot item show", "read", {
    reason: "Hidden: shows one item (bots.items.show).",
    source: "src/cli/specs/bot-items.ts:175; src/cli/bots/bot-items.ts",
  }),
  entry("cli:bot list", "read", {
    reason: "Lists the bots the caller can reach (bots.roster).",
    source: "src/cli/specs/bot.ts:42; src/cli/bots/bot.ts",
  }),
  entry("cli:bot look-around set", "exec", {
    reason:
      "Hidden: turns on or changes a bot's scheduled Look around runs, which start its agent (bots.lookAround.set).",
    source: "src/cli/specs/bot.ts:251; src/cli/bots/bot-look-around.ts",
  }),
  entry("cli:bot memory forget", "destructive", {
    reason:
      "Hidden: removes a fact from the bot's MEMORY.md; nothing keeps it (bots.memory.forget).",
    source: "src/cli/specs/bot.ts:90; src/cli/bots/bot.ts",
  }),
  entry("cli:bot new-chat", "destructive", {
    reason:
      "Hidden: starts a new Home Chat and drops the requests the old one never read; they cannot be brought back (bots.chat.reset).",
    source: "src/cli/specs/bot.ts:79; src/cli/bots/bot.ts; src/main/runtime/rpc/methods/bots.ts:61",
  }),
  entry("cli:bot reply", "exec", {
    reason:
      "Answers as the bot in an issue, pull request or thread and uploads --file files from the machine running the CLI; the backend refuses --file on paired targets (connector.reply).",
    source: "src/cli/specs/bot.ts:111; src/cli/bots/bot-reply.ts; src/cli/bots/bot-reply.ts:215",
  }),
  entry("cli:bot suggest", "write", {
    reason: "Hidden: adds a suggestion for the owner (bots.suggest).",
    source: "src/cli/specs/bot.ts:101; src/cli/bots/bot-look-around.ts",
  }),
  entry("cli:bot tools", "read", {
    reason:
      "Lists a bot's tools; the health check starts the tools the owner configured, never a caller command (bots.tools.list, bots.tools.problems).",
    source:
      "src/cli/specs/bot.ts:193; src/cli/bots/bot-tools.ts; src/main/bots/bot-tool-health-checks.ts:12",
  }),
  entry("cli:bot tools add", "exec", {
    reason: "Gives a bot an MCP server by URL or by the command that starts it (bots.tools.add).",
    source: "src/cli/specs/bot.ts:203; src/cli/bots/bot-tools.ts",
  }),
  entry("cli:bot tools connect", "admin", {
    reason: "Signs one of a bot's tools in to its service (bots.tools.signIn.start).",
    source: "src/cli/specs/bot.ts:221; src/cli/bots/bot-tools.ts",
  }),
  entry("cli:bot tools rm", "destructive", {
    reason:
      "Removes a tool from a bot and signs it out, deleting its stored sign-in, which only a person can redo (bots.tools.remove).",
    source:
      "src/cli/specs/bot.ts:214; src/main/runtime/rpc/methods/bots-tools.ts:263; src/main/bots/bot-tools-removal.ts:27",
  }),
  entry("cli:bot work forget", "write", {
    reason:
      "Hidden: forgets a conversation's work so the next request starts a new worker (bots.work.forget).",
    source: "src/cli/specs/bot.ts:241; src/cli/bots/bot-work.ts",
  }),
  entry("cli:bot work list", "read", {
    reason: "Hidden: lists the workers a bot started (bots.work.list).",
    source: "src/cli/specs/bot.ts:233; src/cli/bots/bot-work.ts",
  }),
];
