import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../cli-catalog.js";
import { describeOperation } from "./operation-description.js";
import { findSecondRuntimeNotes } from "./second-runtime-notes.js";

describe("findSecondRuntimeNotes", () => {
  it.each([
    ["bot work list", "ORCA_MCP_TARGETS"],
    ["worktree activate", "recipe VM"],
  ])("gives %s its note, which orca_describe shows", (name, words) => {
    const command = getCliCatalog().findCommand(name);

    const notes = findSecondRuntimeNotes(command);

    expect(notes).toHaveLength(1);
    expect(notes[0]?.text).toContain(words);
    expect(describeOperation({ surface: "cli", name })?.notes).toContainEqual(notes[0]);
  });

  it("gives no note to any other command, or to a pre-parser entry point", () => {
    expect(findSecondRuntimeNotes(getCliCatalog().findCommand("worktree list"))).toEqual([]);
    expect(findSecondRuntimeNotes(undefined)).toEqual([]);
  });
});
