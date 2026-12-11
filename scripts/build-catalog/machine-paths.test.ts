import { describe, expect, it } from "vitest";
import { assertNoMachinePaths, ORCA_PLACEHOLDER_PATHS } from "./machine-paths.js";

/** Obviously fake machine details. */
const MACHINE = {
  paths: ["/srv/builder/home", "/tmp/builder", "/srv/builder/orca-checkout"],
  userName: "builder",
};

describe("assertNoMachinePaths", () => {
  it("accepts text with no paths at all", () => {
    expect(() => assertNoMachinePaths('{"name":"worktree list"}', MACHINE)).not.toThrow();
  });

  it("accepts Orca's two placeholder paths exactly", () => {
    const text = ORCA_PLACEHOLDER_PATHS.map((path) => `--path ${path}`).join(" ");

    expect(() => assertNoMachinePaths(text, MACHINE)).not.toThrow();
  });

  it("refuses a home-directory path that is not on the allow-list", () => {
    const text = "orca search kernel --path /Users/someone/orca";

    expect(() => assertNoMachinePaths(text, MACHINE)).toThrow(/home-directory path/);
  });

  it("refuses a placeholder user with another directory", () => {
    expect(() => assertNoMachinePaths("--path /home/me/other", MACHINE)).toThrow(
      /home-directory path/,
    );
  });

  it("accepts a shared temporary root, but not a path under it from this machine", () => {
    const linux = { ...MACHINE, paths: [...MACHINE.paths, "/tmp"] };

    expect(() => assertNoMachinePaths("so /tmp and /private/tmp match", linux)).not.toThrow();
    expect(() => assertNoMachinePaths("/tmp/builder/orca", linux)).toThrow(
      /path from this machine/,
    );
  });

  it("refuses one of this machine's paths", () => {
    const text = "/srv/builder/orca-checkout/src/cli/specs/core.ts";

    expect(() => assertNoMachinePaths(text, MACHINE)).toThrow(/path from this machine/);
  });

  it("refuses the user name as a path segment", () => {
    expect(() => assertNoMachinePaths("C:\\builder\\orca", MACHINE)).toThrow(/user name/);
    expect(() => assertNoMachinePaths("/var/builder/orca", MACHINE)).toThrow(/user name/);
  });

  it("does not quote what it found", () => {
    expect(() => assertNoMachinePaths("/Users/secret-name/x", MACHINE)).toThrow(
      /^(?!.*secret-name)/,
    );
  });
});
