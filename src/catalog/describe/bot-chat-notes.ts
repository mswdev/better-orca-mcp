import type { CliCommandEntry } from "../catalog-entry.js";
import type { OperationNote } from "./operation-notes.js";

/**
 * Notes on the commands Orca's CLI runs only from inside a bot's chat, or from an agent a message
 * woke. The CLI learns that from variables Orca sets in that chat's or pane's environment
 * (`ORCA_AGENT_SESSION_ID`, `ORCA_PANE_KEY`, `ORCA_AGENT_PANE`). This server never passes those
 * to the CLI it starts, because no ambient variable may choose who the caller is
 * (`AMBIENT_SELECTION_VARIABLES` in `src/backend/ambient-variables.ts`), and no flag names a chat in
 * their place. So Orca refuses these commands through this server, before it calls its runtime.
 * Their classes stay as they are: they say what a command would do where it runs. Each was checked
 * at the pinned commit (`orca-pin.json`).
 */

/** Why the CLI cannot tell it runs in a bot's chat when this server starts it. */
const NO_CHAT_HERE =
  "this server never passes ORCA_AGENT_SESSION_ID, the variable that names the chat, to the CLI, because no ambient variable may choose who the caller is";

/** Where the CLI reads the chat's session id, at the pinned commit. */
const SESSION_ID_SOURCE =
  "src/shared/agent-session/lifecycle/launch/agent-session-caller-env.ts:94-99 (readInjectedAgentSessionId)";

const SLACK_NOTE: OperationNote = {
  text: `Orca refuses this command through this server with \`not_a_bot_session\`: Orca's CLI runs it only as the bot whose chat or automation run it is in, and ${NO_CHAT_HERE}.`,
  source: `src/cli/slack/slack.ts:67-73 (sessionOf), 163-176; ${SESSION_ID_SOURCE}`,
};

/** The words of a note on a command Orca's CLI runs only from a bot's chat. */
const BOT_CHAT_ONLY_TEXT = `Orca refuses this command through this server ("Run this from a bot's chat."): Orca's CLI runs it only from a bot's chat, and ${NO_CHAT_HERE}.`;

const BOT_CONNECTORS_NOTE: OperationNote = {
  text: BOT_CHAT_ONLY_TEXT,
  source: `src/cli/bots/bot-connectors.ts:12-16; ${SESSION_ID_SOURCE}`,
};

const BOT_COMPOSIO_NOTE: OperationNote = {
  text: BOT_CHAT_ONLY_TEXT,
  source: `src/cli/bots/bot-composio.ts:9-15 (callerSessionId), 17-38; ${SESSION_ID_SOURCE}`,
};

const BOT_IMPORT_NOTE: OperationNote = {
  text: BOT_CHAT_ONLY_TEXT,
  source: `src/cli/bots/bot-import.ts:22-28 (requireCaller), 137, 150; ${SESSION_ID_SOURCE}`,
};

const BOT_GOOGLE_SETUP_NOTE: OperationNote = {
  text: BOT_CHAT_ONLY_TEXT,
  source: `src/cli/bots/bot-google-setup.ts:25-31 (botCaller), 123-177; ${SESSION_ID_SOURCE}`,
};

const BOT_CREATE_NOTE: OperationNote = {
  text: `Orca refuses this command through this server. Without --offer, Orca's CLI refuses it everywhere: only the owner creates a bot, in Orca. With --offer, it runs only from a bot's chat, and ${NO_CHAT_HERE}.`,
  source: `src/cli/bots/bot-create.ts:125-129 (offer), 175-187; ${SESSION_ID_SOURCE}`,
};

const BOT_REPLY_NOTE: OperationNote = {
  text: "Orca refuses this command through this server: Orca's CLI runs it only from an agent a Slack, GitHub or Linear message woke, which it knows by the agent's pane (ORCA_PANE_KEY or ORCA_AGENT_PANE) or chat (ORCA_AGENT_SESSION_ID), and --leave-thread only from a bot's chat. This server never passes those variables to the CLI, because no ambient variable may choose who the caller is.",
  source: `src/cli/bots/bot-reply.ts:59-74 (replyCaller), 205-212; src/cli/bots/bot-reply-leave-thread.ts:23-26; ${SESSION_ID_SOURCE}`,
};

/** The Slack commands, every one of which acts as a bot. */
const SLACK_COMMANDS: readonly string[] = [
  "slack attach",
  "slack canvas",
  "slack check",
  "slack delete",
  "slack edit",
  "slack find",
  "slack list",
  "slack pin",
  "slack post",
  "slack react",
  "slack read",
  "slack scheduled",
];

/** The `bot google-setup` commands, every one of which names the bot by its chat. */
const GOOGLE_SETUP_COMMANDS: readonly string[] = [
  "bot google-setup answer",
  "bot google-setup done",
  "bot google-setup fail",
  "bot google-setup need-user",
  "bot google-setup set",
  "bot google-setup show",
  "bot google-setup start",
  "bot google-setup step",
];

/** The note on each command only a bot's chat, or an agent a message woke, can run. */
const NOTE_BY_COMMAND: ReadonlyMap<string, OperationNote> = new Map([
  ...SLACK_COMMANDS.map((name) => [name, SLACK_NOTE] as const),
  ...GOOGLE_SETUP_COMMANDS.map((name) => [name, BOT_GOOGLE_SETUP_NOTE] as const),
  ["bot connectors", BOT_CONNECTORS_NOTE],
  ["bot composio events", BOT_COMPOSIO_NOTE],
  ["bot composio setup", BOT_COMPOSIO_NOTE],
  ["bot import plan", BOT_IMPORT_NOTE],
  ["bot import done", BOT_IMPORT_NOTE],
  ["bot create", BOT_CREATE_NOTE],
  ["bot reply", BOT_REPLY_NOTE],
]);

/**
 * The note on a command Orca refuses through this server because only a bot's chat, or an agent a
 * message woke, can run it.
 *
 * @param command - The command's catalog entry; undefined for a pre-parser entry point.
 * @returns The note, or none for any other command.
 */
export function findBotChatNotes(command: CliCommandEntry | undefined): OperationNote[] {
  const note = command === undefined ? undefined : NOTE_BY_COMMAND.get(command.name);
  return note === undefined ? [] : [note];
}
