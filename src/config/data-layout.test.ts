import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DATA_DIRECTORY_MODE,
  DATA_FILE_MODE,
  ensureDataLayout,
  inspectDataLayout,
  resolveDataLayout,
} from "./data-layout.js";

const PERMISSION_BITS = 0o777;

/** The permission bits of a path. */
function modeOf(path: string): number {
  return statSync(path).mode & PERMISSION_BITS;
}

describe("data layout constants", () => {
  it("restricts directories and files to the owner", () => {
    expect(DATA_DIRECTORY_MODE).toBe(0o700);
    expect(DATA_FILE_MODE).toBe(0o600);
  });
});

describe("resolveDataLayout", () => {
  it("places orca, audit and oauth under the data directory, and the OAuth files in oauth", () => {
    expect(resolveDataLayout("/data")).toEqual({
      root: "/data",
      orca: "/data/orca",
      audit: "/data/audit",
      oauth: "/data/oauth",
      oauthDatabase: "/data/oauth/oauth.sqlite",
      oauthKeys: "/data/oauth/keys.json",
    });
  });

  it("refuses a relative data directory", () => {
    expect(() => resolveDataLayout("data")).toThrow(/absolute/);
  });
});

describe("ensureDataLayout", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** A fresh temporary directory, removed after the test. */
  function temporaryDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), "data-layout-test-"));
    directories.push(directory);
    return directory;
  }

  it("creates the data directory and every subdirectory with mode 0700", async () => {
    const root = join(temporaryDirectory(), "data");

    const layout = await ensureDataLayout(root);

    for (const directory of [layout.root, layout.orca, layout.audit, layout.oauth]) {
      expect(modeOf(directory)).toBe(DATA_DIRECTORY_MODE);
    }
  });

  it("tightens a subdirectory that already exists with wider permissions", async () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, "audit"), { mode: 0o755 });

    const layout = await ensureDataLayout(root);

    expect(modeOf(layout.audit)).toBe(DATA_DIRECTORY_MODE);
  });

  it("is safe to run twice", async () => {
    const root = join(temporaryDirectory(), "data");
    await ensureDataLayout(root);

    const layout = await ensureDataLayout(root);

    expect(modeOf(layout.orca)).toBe(DATA_DIRECTORY_MODE);
  });
});

describe("inspectDataLayout", () => {
  const created: string[] = [];

  /** A new empty directory under the system's temporary directory. */
  function scratchDirectory(): string {
    const directory = mkdtempSync(join(tmpdir(), "inspect-layout-"));
    created.push(directory);
    return directory;
  }

  afterEach(() => {
    for (const directory of created.splice(0)) {
      chmodSync(directory, DATA_DIRECTORY_MODE);
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("reports a layout ensureDataLayout made as private throughout", async () => {
    const data = join(scratchDirectory(), "data");
    await ensureDataLayout(data);

    const state = await inspectDataLayout(data);

    expect(state).toEqual({ root: "private", orca: "private", audit: "private", oauth: "private" });
  });

  it("reports a missing layout, a too-open directory and a file in a directory's place", async () => {
    const data = scratchDirectory();
    chmodSync(data, 0o755);
    writeFileSync(join(data, "audit"), "");
    mkdirSync(join(data, "oauth"), { mode: 0o750 });

    const state = await inspectDataLayout(data);
    const missing = await inspectDataLayout(join(data, "absent"));

    expect(state).toEqual({
      root: "too_open",
      orca: "missing",
      audit: "not_a_directory",
      oauth: "too_open",
    });
    expect(missing).toEqual({
      root: "missing",
      orca: "missing",
      audit: "missing",
      oauth: "missing",
    });
  });

  it("reports a directory it cannot examine as unreadable", async () => {
    const data = scratchDirectory();
    mkdirSync(join(data, "orca"), { mode: DATA_DIRECTORY_MODE });
    // Without search permission on the data directory, nothing inside it can be examined.
    chmodSync(data, 0o600);

    const state = await inspectDataLayout(data);

    expect(state.orca).toBe(process.getuid?.() === 0 ? "private" : "unreadable");
  });
});
