import { afterEach, describe, expect, it } from "vitest";
import { clearSecretValues, registerSecretValues } from "../redaction.js";
import { assertInsideRunner, commandPath, redact, redactContent, runOrcaCli } from "./orca-cli.js";

/** Shaped like Orca's search cursor: a prefix and base64 JSON with no credential in it. */
const CURSOR = `ss2.${Buffer.from(JSON.stringify({ v: 2, i: "row-1", o: 2 })).toString("base64url")}`;
const FAKE_PAIRING_LINK = "orca://pair?code=fake-pairing-code-for-tests";
const FAKE_REGISTERED_SECRET = "fake-registered-secret-value";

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

describe("redaction levels for CLI output", () => {
  afterEach(() => {
    clearSecretValues();
  });

  it("keeps a page cursor at the content level and removes it at the strict level", () => {
    const output = JSON.stringify({ page: { cursor: CURSOR } });

    expect(redactContent(output, [])).toContain(CURSOR);
    expect(redact(output, [])).not.toContain(CURSOR);
  });

  it("removes a pairing link and a registered secret at both levels", () => {
    registerSecretValues([FAKE_REGISTERED_SECRET]);
    const output = `link ${FAKE_PAIRING_LINK} and ${FAKE_REGISTERED_SECRET}`;

    for (const redacted of [redact(output, []), redactContent(output, [])]) {
      expect(redacted).not.toContain("fake-pairing-code-for-tests");
      expect(redacted).not.toContain(FAKE_REGISTERED_SECRET);
    }
  });

  it("removes the run's own secrets at the content level", () => {
    expect(redactContent("a SECRET b", ["SECRET"])).toBe("a [redacted] b");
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
