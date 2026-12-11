import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLI_NAME,
  LINUX_CLI_NAME,
  neutralWorkingDirectory,
  resolveCliExecutable,
} from "./cli-executable.js";

describe("resolveCliExecutable", () => {
  it("uses the configured path on every platform", () => {
    const configured = "/path/to/orca";

    const executable = resolveCliExecutable(configured, "linux");

    expect(executable).toBe(configured);
  });

  it("runs orca-ide on Linux, never a bare orca", () => {
    expect(resolveCliExecutable(undefined, "linux")).toBe(LINUX_CLI_NAME);
  });

  it("runs orca on macOS and Windows", () => {
    expect(resolveCliExecutable(undefined, "darwin")).toBe(DEFAULT_CLI_NAME);
    expect(resolveCliExecutable(undefined, "win32")).toBe(DEFAULT_CLI_NAME);
  });

  it("defaults to the running platform", () => {
    const expected = process.platform === "linux" ? LINUX_CLI_NAME : DEFAULT_CLI_NAME;

    expect(resolveCliExecutable(undefined)).toBe(expected);
  });
});

describe("neutralWorkingDirectory", () => {
  it("is a filesystem root, which holds no repository or Orca workspace", () => {
    const directory = neutralWorkingDirectory();

    expect(isAbsolute(directory)).toBe(true);
    expect(directory).toMatch(/^(\/|[A-Za-z]:\\)$/);
  });
});
