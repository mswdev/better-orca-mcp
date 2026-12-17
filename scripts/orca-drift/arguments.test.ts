import { describe, expect, it } from "vitest";
import { parseDriftArguments } from "./arguments.js";

describe("parseDriftArguments", () => {
  it("bumps for real to Orca's latest release by default, printing the report", () => {
    expect(parseDriftArguments([])).toEqual({
      dryRun: false,
      release: undefined,
      reportFile: undefined,
      help: false,
    });
  });

  it("reads a dry run to a named release", () => {
    const args = parseDriftArguments(["--dry-run", "--release", "v1.4.312"]);

    expect(args).toMatchObject({ dryRun: true, release: "v1.4.312" });
  });

  it("reads where to write the report", () => {
    expect(parseDriftArguments(["--report=report.md"]).reportFile).toBe("report.md");
  });

  it("refuses --report with --dry-run, which writes nothing outside its folder", () => {
    expect(() => parseDriftArguments(["--dry-run", "--report", "report.md"])).toThrow(
      /a dry run prints its report/,
    );
  });

  it.each([["--releases", "v1"], ["v1.4.312"], ["--release"]])("refuses %j", (...argv) => {
    expect(() => parseDriftArguments(argv)).toThrow();
  });
});
