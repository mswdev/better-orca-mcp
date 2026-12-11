import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { describeOperation } from "../../catalog/describe/operation-description.js";
import { toDescriptionOutput } from "./description-output.js";

describe("toDescriptionOutput", () => {
  it("gives null class, reason and rule for an unclassified command", () => {
    const sources = { catalog: getCliCatalog(), table: [], curated: [] };
    const description = describeOperation({ surface: "cli", name: "worktree list" }, sources);

    const output = description === undefined ? undefined : toDescriptionOutput(description);

    expect(output).toMatchObject({ operationClass: null, classReason: null, argumentRule: null });
  });

  it("names the kind of value that keeps a flag plain", () => {
    const description = describeOperation({ surface: "cli", name: "orchestration send" });

    const output = description === undefined ? undefined : toDescriptionOutput(description);

    expect(output?.argumentRule?.plainFlags).toContainEqual(
      expect.objectContaining({ name: "to", plainValue: "terminal-handle" }),
    );
  });
});
