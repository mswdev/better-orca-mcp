import { describe, expect, it } from "vitest";
import { assertInsideRunner, commandPath, redact, runOrcaCli } from "./orca-cli.js";

describe("assertInsideRunner", () => {
  it("refuses to run Orca outside the integration runner container", async () => {
    expect(() => assertInsideRunner()).toThrow(/only inside the integration runner/);
    await expect(runOrcaCli(["status"])).rejects.toThrow(/only inside the integration runner/);
  });
});

describe("redact", () => {
  it("replaces every occurrence of every secret", () => {
    expect(redact("a SECRET b SECRET c TOKEN", ["SECRET", "TOKEN"])).toBe(
      "a [redacted] b [redacted] c [redacted]",
    );
  });

  it("ignores empty secrets", () => {
    expect(redact("unchanged", [""])).toBe("unchanged");
  });
});

describe("commandPath", () => {
  it("keeps the command words and drops every flag and value", () => {
    expect(commandPath(["environment", "add", "--name", "x", "--pairing-code", "secret"])).toBe(
      "environment add",
    );
  });

  it("keeps a command with no flags whole", () => {
    expect(commandPath(["status"])).toBe("status");
  });
});
