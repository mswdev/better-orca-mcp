import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compareDirectories, writeVendoredFiles } from "./vendored-files.js";

describe("compareDirectories", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "vendored-files-test-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("finds nothing when the directories match byte for byte", () => {
    const files = new Map([
      ["a.js", "one"],
      ["b.json", "{}"],
    ]);
    writeVendoredFiles(join(root, "committed"), files);
    writeVendoredFiles(join(root, "fresh"), files);

    expect(compareDirectories(join(root, "committed"), join(root, "fresh"))).toEqual([]);
  });

  it("names missing, stale and different files", () => {
    writeVendoredFiles(
      join(root, "committed"),
      new Map([
        ["old.js", "x"],
        ["same.js", "1"],
        ["changed.js", "a"],
      ]),
    );
    writeVendoredFiles(
      join(root, "fresh"),
      new Map([
        ["new.js", "y"],
        ["same.js", "1"],
        ["changed.js", "b"],
      ]),
    );

    expect(compareDirectories(join(root, "committed"), join(root, "fresh"))).toEqual([
      "differs from a fresh generation: changed.js",
      "missing from the committed directory: new.js",
      "not generated any more: old.js",
    ]);
  });

  it("treats a missing committed directory as empty", () => {
    mkdirSync(join(root, "fresh"));
    writeFileSync(join(root, "fresh", "a.js"), "one");

    expect(compareDirectories(join(root, "absent"), join(root, "fresh"))).toEqual([
      "missing from the committed directory: a.js",
    ]);
  });

  it("replaces a directory's old contents when writing", () => {
    writeVendoredFiles(join(root, "out"), new Map([["stale.js", "x"]]));
    writeVendoredFiles(join(root, "out"), new Map([["a.js", "one"]]));
    writeVendoredFiles(join(root, "expected"), new Map([["a.js", "one"]]));

    expect(compareDirectories(join(root, "out"), join(root, "expected"))).toEqual([]);
  });
});
