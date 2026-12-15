import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { describeOperation } from "./operation-description.js";
import { findSenderNotes } from "./orchestration-sender-notes.js";

const catalog = getCliCatalog();

/**
 * The orchestration commands that take `--from` but get no note: the backend sets it on `send`,
 * refuses `approve` whole, and Orca has retired `coordinator-start`.
 */
const NOT_NOTED = [
  "orchestration approve",
  "orchestration coordinator-start",
  "orchestration send",
];

/** The orchestration commands that take `--from`, at the pinned commit. */
const TAKING_FROM = catalog.commands
  .filter((command) => command.name.startsWith("orchestration "))
  .filter((command) => command.flags.some((flag) => flag.name === "from"))
  .map((command) => command.name)
  .sort();

/** The commands `orca_describe` shows a note about `--from` on. */
function commandsWithNote(): string[] {
  return catalog.commands
    .filter((command) =>
      describeOperation({ surface: "cli", name: command.name })?.notes.some((note) =>
        note.text.startsWith("--from"),
      ),
    )
    .map((command) => command.name)
    .sort();
}

describe("findSenderNotes", () => {
  it("is on every orchestration command that takes --from but the named three, and on no other", () => {
    const expected = TAKING_FROM.filter((name) => !NOT_NOTED.includes(name));

    expect(expected).toHaveLength(15);
    expect(commandsWithNote()).toEqual(expected);
  });

  it("says this server does not check that the caller is the party --from names", () => {
    const [note] = findSenderNotes(catalog.findCommand("orchestration reply"));

    expect(note?.text).toContain("does not check that the caller is that party");
    expect(note?.text).toContain("a party other than the one calling");
  });

  it("adds that --from is dropped with --run on the two lists", () => {
    for (const name of ["orchestration gate-list", "orchestration task-list"]) {
      const texts = findSenderNotes(catalog.findCommand(name)).map((note) => note.text);

      expect(texts).toEqual([
        expect.stringContaining("does not check that the caller is that party"),
        expect.stringContaining("With --run"),
      ]);
    }
  });

  it("says --from on dispatch-show names no caller", () => {
    const texts = findSenderNotes(catalog.findCommand("orchestration dispatch-show")).map(
      (note) => note.text,
    );

    expect(texts).toEqual([expect.stringContaining("as no party")]);
  });

  it("leaves a --from that names no sender, and pre-parser entry points, without one", () => {
    expect(findSenderNotes(catalog.findCommand("calendar list"))).toEqual([]);
    expect(findSenderNotes(catalog.findCommand("drag"))).toEqual([]);
    expect(findSenderNotes(undefined)).toEqual([]);
  });

  it("cites Orca source for every note", () => {
    const notes = TAKING_FROM.flatMap((name) => findSenderNotes(catalog.findCommand(name)));

    expect(notes.every((note) => note.source.startsWith("src/"))).toBe(true);
  });
});
