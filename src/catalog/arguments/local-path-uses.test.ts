import { describe, expect, it } from "vitest";
import type { CliCommandEntry } from "../catalog-entry.js";
import { getCliCatalog } from "../cli-catalog.js";
import { findLocalPathUses } from "./local-path-uses.js";

const catalog = getCliCatalog();

/** The catalog command of a name; fails the test when it is missing. */
function command(name: string): CliCommandEntry {
  const found = catalog.findCommand(name);
  if (found === undefined) {
    throw new Error(`No catalog command ${name}`);
  }
  return found;
}

describe("findLocalPathUses", () => {
  it("finds a local-path flag the call passes", () => {
    const call = { positionals: [], flags: { "body-file": "notes.txt", to: "term_1" } };

    const uses = findLocalPathUses(command("orchestration send"), call);

    expect(uses).toEqual(["body-file"]);
  });

  it("finds a local-path flag a positional fills", () => {
    const call = { positionals: ["report.pdf"], flags: {} };

    const uses = findLocalPathUses(command("drive upload"), call);

    expect(uses).toEqual(["path"]);
  });

  it("lists each flag once, in the table's order", () => {
    const call = { positionals: ["ref"], flags: { out: "a", download: "b", ref: "c" } };

    const uses = findLocalPathUses(command("gmail read"), call);

    expect(uses).toEqual(["download", "out"]);
  });

  it("finds none for a call without local-path flags", () => {
    const call = { positionals: ["ref"], flags: { offset: "2" } };

    expect(findLocalPathUses(command("drive read"), call)).toEqual([]);
    expect(findLocalPathUses(command("status"), { positionals: [], flags: {} })).toEqual([]);
  });
});
