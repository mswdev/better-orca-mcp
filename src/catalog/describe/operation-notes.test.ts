import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { findOperationNotes } from "./operation-notes.js";

const catalog = getCliCatalog();

/** The notes for a command path, through its catalog entry. */
function notesOf(name: string): string[] {
  return findOperationNotes(catalog.findCommand(name)).map((note) => note.text);
}

describe("findOperationNotes", () => {
  it("names the refused trigger flags on both automation commands, and the routing on create", () => {
    expect(notesOf("automations create")).toEqual([
      expect.stringContaining("refuses --on, --host and --project-host-setup"),
      expect.stringContaining("managed SSH host"),
    ]);
    expect(notesOf("automations edit")).toEqual([
      expect.stringContaining("refuses --on, --host and --project-host-setup"),
    ]);
  });

  it("names the desktop reveal on terminal switch and its alias", () => {
    expect(notesOf("terminal focus")).toEqual([expect.stringContaining("Orca desktop app")]);
  });

  it("names the saved picture on both browser screenshot commands", () => {
    expect(notesOf("screenshot")).toEqual([expect.stringContaining("temporary folder")]);
    expect(notesOf("full-screenshot")).toEqual([expect.stringContaining("temporary folder")]);
  });

  it("names the saved picture on every computer command that takes --no-screenshot", () => {
    const withSwitch = catalog.commands.filter((command) =>
      command.flags.some((flag) => flag.name === "no-screenshot"),
    );

    const notes = withSwitch.map((command) => findOperationNotes(command).map((note) => note.text));

    expect(withSwitch.length).toBeGreaterThan(0);
    expect(notes.every((texts) => texts.some((text) => text.includes("--no-screenshot")))).toBe(
      true,
    );
  });

  it("has none for an ordinary command or a pre-parser entry point", () => {
    expect(notesOf("worktree list")).toEqual([]);
    expect(findOperationNotes(undefined)).toEqual([]);
  });

  it("cites Orca source for every note", () => {
    const notes = catalog.commands.flatMap((command) => findOperationNotes(command));

    expect(notes.every((note) => note.source.startsWith("src/"))).toBe(true);
  });
});
