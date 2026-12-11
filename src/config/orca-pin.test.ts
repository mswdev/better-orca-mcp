import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "tsup";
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

describe("loadOrcaPin in a bundle", () => {
  /** Inside the repository, so the bundle's external `zod` import resolves; far from orca-pin.json. */
  const BUNDLE_PARENT = join("node_modules", ".cache");
  const BUNDLE_TIMEOUT_MS = 30_000;
  let bundleDirectory = "";

  afterEach(() => {
    rmSync(bundleDirectory, { recursive: true, force: true });
  });

  it(
    "carries the pin inside the bundle, so it reads no file and works from any directory",
    async () => {
      mkdirSync(BUNDLE_PARENT, { recursive: true });
      bundleDirectory = mkdtempSync(join(BUNDLE_PARENT, "orca-pin-bundle-"));
      await build({
        entry: { "orca-pin": "src/config/orca-pin.ts" },
        outDir: bundleDirectory,
        format: "esm",
        target: "node24",
        config: false,
        silent: true,
      });
      const bundleUrl = pathToFileURL(resolve(bundleDirectory, "orca-pin.js")).href;
      const script = `const { loadOrcaPin } = await import(${JSON.stringify(bundleUrl)}); process.stdout.write(loadOrcaPin().version);`;

      const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: tmpdir(),
        encoding: "utf8",
      });

      expect(run.stderr).toBe("");
      expect(run.stdout).toBe(loadOrcaPin().version);
    },
    BUNDLE_TIMEOUT_MS,
  );
});
