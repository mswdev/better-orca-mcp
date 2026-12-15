import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { findBotChatNotes } from "./bot-chat-notes.js";
import { describeOperation } from "./operation-description.js";

const catalog = getCliCatalog();
/** Every command's canonical path; aliases left out. */
const COMMAND_NAMES = catalog.commands.map((command) => command.name);

/** Every command only a bot's chat, or an agent a message woke, can run, at the pinned commit. */
const BOT_CHAT_COMMANDS = [
  ...COMMAND_NAMES.filter((name) => name.startsWith("slack ")),
  ...COMMAND_NAMES.filter((name) => name.startsWith("bot google-setup ")),
  "bot composio events",
  "bot composio setup",
  "bot connectors",
  "bot create",
  "bot import done",
  "bot import plan",
  "bot reply",
].sort();

/** The commands `orca_describe` shows a bot-chat note on. */
function commandsWithNote(): string[] {
  return catalog.commands
    .filter((command) =>
      describeOperation({ surface: "cli", name: command.name })?.notes.some((note) =>
        note.text.startsWith("Orca refuses this command through this server"),
      ),
    )
    .map((command) => command.name)
    .sort();
}

describe("findBotChatNotes", () => {
  it("is on every command only a bot's chat can run, and on no other", () => {
    expect(BOT_CHAT_COMMANDS).toHaveLength(27);
    expect(commandsWithNote()).toEqual(BOT_CHAT_COMMANDS);
  });

  it("says why Orca refuses each one through this server", () => {
    const notes = BOT_CHAT_COMMANDS.flatMap((name) => findBotChatNotes(catalog.findCommand(name)));

    expect(notes).toHaveLength(BOT_CHAT_COMMANDS.length);
    for (const note of notes) {
      expect(note.text).toMatch(/never passes/);
      expect(note.source).toMatch(/^src\/cli\/(slack|bots)\//);
    }
  });

  it("names Orca's own refusal for Slack, and the two cases of bot create", () => {
    const [slack] = findBotChatNotes(catalog.findCommand("slack post"));
    const [create] = findBotChatNotes(catalog.findCommand("bot create"));

    expect(slack?.text).toContain("`not_a_bot_session`");
    expect(create?.text).toMatch(/Without --offer.*With --offer/);
  });

  it("leaves bot commands that run anywhere, and pre-parser entry points, without one", () => {
    expect(findBotChatNotes(catalog.findCommand("bot import read"))).toEqual([]);
    expect(findBotChatNotes(catalog.findCommand("bot list"))).toEqual([]);
    expect(findBotChatNotes(undefined)).toEqual([]);
  });
});
