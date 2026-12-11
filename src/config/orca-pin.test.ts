import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadOrcaPin, type OrcaPin } from "./orca-pin.js";

const VALID_PIN: OrcaPin = {
  version: "1.2.3",
  tag: "v1.2.3",
  commit: "a".repeat(40),
  serverTarballs: {
    x64: { file: "orca-server-linux-x64.tar.gz", sha256: "c".repeat(64) },
    arm64: { file: "orca-server-linux-arm64.tar.gz", sha256: "d".repeat(64) },
  },
};

describe("loadOrcaPin", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** Writes a pin file with the given content and returns its path. */
  function writePin(content: unknown): string {
    const directory = mkdtempSync(join(tmpdir(), "orca-pin-test-"));
    directories.push(directory);
    const path = join(directory, "orca-pin.json");
    writeFileSync(path, JSON.stringify(content));
    return path;
  }

  it("reads the repository's pin file", () => {
    const pin = loadOrcaPin();

    expect(pin.tag).toBe(`v${pin.version}`);
    expect(pin.serverTarballs.x64.file).toBe("orca-server-linux-x64.tar.gz");
    expect(pin.serverTarballs.arm64.file).toBe("orca-server-linux-arm64.tar.gz");
  });

  it("accepts a valid pin", () => {
    expect(loadOrcaPin(writePin(VALID_PIN))).toEqual(VALID_PIN);
  });

  it("refuses a tag that does not match the version", () => {
    expect(() => loadOrcaPin(writePin({ ...VALID_PIN, tag: "v9.9.9" }))).toThrow(/tag/);
  });

  it("refuses a short commit", () => {
    expect(() => loadOrcaPin(writePin({ ...VALID_PIN, commit: "abc1234" }))).toThrow();
  });

  it("refuses a second commit field, so only one commit is ever pinned", () => {
    const pin = { ...VALID_PIN, sourceCommit: "b".repeat(40) };

    expect(() => loadOrcaPin(writePin(pin))).toThrow(/sourceCommit/);
  });

  it("refuses a malformed checksum", () => {
    const pin = {
      ...VALID_PIN,
      serverTarballs: {
        ...VALID_PIN.serverTarballs,
        x64: { file: "orca-server-linux-x64.tar.gz", sha256: "xyz" },
      },
    };

    expect(() => loadOrcaPin(writePin(pin))).toThrow();
  });
});
