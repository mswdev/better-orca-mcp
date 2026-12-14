import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { fencedOrchestrationNotesOf } from "./fenced-orchestration-methods.js";
import { describeMethod } from "./method-description.js";

/** The text of a method's fence note, or undefined when it has none. */
function fenceNoteOf(name: string): string | undefined {
  return fencedOrchestrationNotesOf(name)[0]?.text;
}

describe("fencedOrchestrationNotesOf", () => {
  it("names only methods the pinned catalog has", () => {
    const orchestration = getRpcCatalog()
      .methods.map((method) => method.name)
      .filter((name) => name.startsWith("orchestration."));

    const fenced = orchestration.filter((name) => fenceNoteOf(name) !== undefined);

    expect(fenced).toHaveLength(29);
  });

  it("points a fenced mutation at the command form", () => {
    const note = fenceNoteOf("orchestration.send");

    expect(note).toMatch(/^Orca refuses this method from this server: /);
    expect(note).toContain("`orchestration_migration_required`");
    expect(note).toContain("`cli:orchestration …`");
  });

  it("says when the two sometimes-fenced methods get through", () => {
    expect(fenceNoteOf("orchestration.check")).toContain("unless the call only reads");
    expect(fenceNoteOf("orchestration.dispatch")).toContain("unless `dryRun` is true");
  });

  it("leaves a method Orca does not fence without a note", () => {
    expect(fencedOrchestrationNotesOf("orchestration.callerShow")).toEqual([]);
  });

  it("reaches orca_describe as one of the method's notes", () => {
    const notes = describeMethod("orchestration.reply")?.notes.map((note) => note.text);

    expect(notes).toEqual([fenceNoteOf("orchestration.reply")]);
  });
});
