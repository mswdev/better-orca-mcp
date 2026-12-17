import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyResults,
  CATALOG_FILES,
  COPIED_PATHS,
  createWorkspace,
  ENTRIES_FILE,
  PIN_FILE,
  VENDORED_DIRECTORY,
} from "./workspace.js";

/** The mode bits that let the group or others in. */
const GROUP_OR_OTHER = 0o077;

let folder: string;
let repository: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "workspace-"));
  repository = join(folder, "repository");
  for (const file of [
    PIN_FILE,
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    ".env",
    "README.md",
    CATALOG_FILES.cli,
    CATALOG_FILES.rpc,
    ENTRIES_FILE,
    join(VENDORED_DIRECTORY, "orca-client.js"),
    join(VENDORED_DIRECTORY, "LICENSE"),
  ]) {
    write(repository, file, `old ${file}`);
  }
  mkdirSync(join(repository, "node_modules"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** Writes a file, creating its directories. */
function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

describe("createWorkspace", () => {
  it("copies only the paths the scripts need, never a local file such as .env", () => {
    const workspace = createWorkspace(repository, folder);

    const copied = readdirSync(workspace.repository).sort();

    expect(copied).toEqual([...COPIED_PATHS, "node_modules"].sort());
    expect(existsSync(join(workspace.repository, ".env"))).toBe(false);
  });

  it("links node_modules to the repository's own", () => {
    const workspace = createWorkspace(repository, folder);

    expect(lstatSync(join(workspace.repository, "node_modules")).isSymbolicLink()).toBe(true);
  });

  it("is private to this user and holds the folders the bump writes to", () => {
    const workspace = createWorkspace(repository, folder);

    expect(statSync(workspace.root).mode & GROUP_OR_OTHER).toBe(0);
    for (const directory of [workspace.downloads, workspace.temporary, workspace.preview]) {
      expect(statSync(directory).isDirectory()).toBe(true);
    }
  });
});

describe("applyResults", () => {
  /** A workspace whose copy holds new versions of every output and of the entry list. */
  function regeneratedWorkspace() {
    const workspace = createWorkspace(repository, folder);
    for (const file of [PIN_FILE, CATALOG_FILES.cli, CATALOG_FILES.rpc, ENTRIES_FILE]) {
      write(workspace.repository, file, `new ${file}`);
    }
    rmSync(join(workspace.repository, VENDORED_DIRECTORY), { recursive: true });
    write(workspace.repository, join(VENDORED_DIRECTORY, "orca-client.js"), "new bundle");
    return workspace;
  }

  /** A file of the repository. */
  function read(file: string): string {
    return readFileSync(join(repository, file), "utf8");
  }

  it("copies the pin and every regenerated output, and never the entry list", () => {
    applyResults(regeneratedWorkspace(), repository, { catalogs: true, vendored: true });

    expect(read(PIN_FILE)).toBe(`new ${PIN_FILE}`);
    expect(read(CATALOG_FILES.rpc)).toBe(`new ${CATALOG_FILES.rpc}`);
    expect(read(join(VENDORED_DIRECTORY, "orca-client.js"))).toBe("new bundle");
    expect(read(ENTRIES_FILE)).toBe(`old ${ENTRIES_FILE}`);
  });

  it("replaces the vendored directory whole, so a file no longer generated goes", () => {
    applyResults(regeneratedWorkspace(), repository, { catalogs: true, vendored: true });

    expect(readdirSync(join(repository, VENDORED_DIRECTORY))).toEqual(["orca-client.js"]);
  });

  it("copies only the pin when no script regenerated anything", () => {
    applyResults(regeneratedWorkspace(), repository, { catalogs: false, vendored: false });

    expect(read(PIN_FILE)).toBe(`new ${PIN_FILE}`);
    expect(read(CATALOG_FILES.cli)).toBe(`old ${CATALOG_FILES.cli}`);
    expect(read(join(VENDORED_DIRECTORY, "LICENSE"))).toBe(
      `old ${join(VENDORED_DIRECTORY, "LICENSE")}`,
    );
  });
});
