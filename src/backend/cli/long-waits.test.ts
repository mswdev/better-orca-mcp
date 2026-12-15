import { describe, expect, it } from "vitest";
import type { CliCommandEntry } from "../../catalog/catalog-entry.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import {
  isLongWait,
  LONG_WAIT_COMMANDS,
  LONG_WAIT_FLAGS,
  LONG_WAIT_FORMS,
  longWaitSlotsFor,
} from "./long-waits.js";

/** Flags that suggest a command waits: a wait, a resumed wait, or a timeout of its own. */
const WAIT_SHAPED_FLAGS = new Set(["wait", "wait-submit", "resume", "timeout", "timeout-ms"]);
/** Command words that suggest a command waits or follows something. */
const WAIT_SHAPED_WORDS = new Set(["wait", "watch"]);

/**
 * The commands that look as if they wait but are in neither list: a command with a wait-shaped
 * flag or word must be a long-wait command, or take a long-wait flag that marks its waiting form.
 */
function unlistedWaitingCommands(commands: readonly CliCommandEntry[]): string[] {
  return commands
    .filter((command) => looksLikeAWait(command))
    .filter((command) => !LONG_WAIT_COMMANDS.has(command.name))
    .filter((command) => !command.flags.some((flag) => LONG_WAIT_FLAGS.has(flag.name)))
    .map((command) => command.name);
}

/** Whether a command has a wait-shaped flag or word. */
function looksLikeAWait(command: CliCommandEntry): boolean {
  const hasWaitShapedFlag = command.flags.some((flag) => WAIT_SHAPED_FLAGS.has(flag.name));
  return hasWaitShapedFlag || command.name.split(" ").some((word) => WAIT_SHAPED_WORDS.has(word));
}

describe("isLongWait", () => {
  it("knows a long-wait command by any path Orca might dispatch", () => {
    expect(isLongWait(["agent", "agent wait"], {})).toBe(true);
    expect(isLongWait(["wait"], {})).toBe(true);
    expect(isLongWait(["orchestration", "orchestration ask"], {})).toBe(true);
  });

  it("knows a waiting form by its flag, whatever the flag's value", () => {
    const check = ["orchestration", "orchestration check"];

    expect(isLongWait(check, { wait: true })).toBe(true);
    expect(isLongWait(["terminal", "terminal send"], { "wait-submit": "5" })).toBe(true);
    expect(isLongWait(check, {})).toBe(false);
  });

  it("knows the waiting form of a command that waits in one form only", () => {
    const send = ["orchestration", "orchestration send"];

    expect(isLongWait(send, { to: "dispatch:ctx_1", type: "status" })).toBe(true);
    expect(isLongWait(send, { to: ["term_1", "dispatch:ctx_1"] })).toBe(true);
    expect(isLongWait(send, { to: "term_1", subject: "dispatch:not-a-target" })).toBe(false);
    expect(isLongWait(send, { to: true })).toBe(false);
    expect(isLongWait(["agent", "agent send"], { to: "dispatch:ctx_1" })).toBe(false);
  });

  it("leaves ordinary calls out", () => {
    expect(isLongWait(["worktree", "worktree list"], { limit: "5" })).toBe(false);
  });
});

describe("longWaitSlotsFor", () => {
  it("keeps one slot for ordinary calls, and lets a wait use the only slot there is", () => {
    expect(longWaitSlotsFor(4)).toBe(3);
    expect(longWaitSlotsFor(2)).toBe(1);
    expect(longWaitSlotsFor(1)).toBe(1);
  });
});

describe("the long-wait lists against the catalog", () => {
  const catalog = getCliCatalog();

  it("names only commands Orca has, none with an alias that would escape the list", () => {
    const names = [...LONG_WAIT_COMMANDS, ...LONG_WAIT_FORMS.map((form) => form.command)];
    const listed = names.map((name) => catalog.findCommand(name));

    expect(listed.map((command) => command?.name)).toEqual(names);
    expect(listed.flatMap((command) => command?.aliases ?? [])).toEqual([]);
  });

  it("names, for each one-form command, a flag the command takes", () => {
    const flagsOf = (name: string) => catalog.findCommand(name)?.flags.map((flag) => flag.name);

    for (const form of LONG_WAIT_FORMS) {
      expect(flagsOf(form.command)).toContain(form.flag);
    }
  });

  it("leaves no command with a wait-shaped flag or word unlisted", () => {
    expect(unlistedWaitingCommands(catalog.commands)).toEqual([]);
  });

  it("fails when Orca gains a waiting command that is not listed", () => {
    const added = { ...catalog.commands[0], name: "deploy wait", flags: [] } as CliCommandEntry;

    expect(unlistedWaitingCommands([...catalog.commands, added])).toEqual(["deploy wait"]);
  });
});
