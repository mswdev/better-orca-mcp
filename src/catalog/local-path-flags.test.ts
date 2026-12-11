import { describe, expect, it } from "vitest";
import { applyCommandPinning } from "../backend/cli/routed/command-pinning.js";
import { getClassificationLookup } from "./classification-lookup.js";
import { getCliCatalog } from "./cli-catalog.js";
import {
  findLocalPathFlags,
  isBackendPinnedFileFlag,
  LOCAL_PATH_FLAGS,
  type LocalPathFlag,
} from "./local-path-flags.js";

const catalog = getCliCatalog();

/** Flag names that look like a path, a file or an output: each must be listed or reviewed here. */
const PATH_LIKE_FLAG =
  /(^|-)(path|paths|dir|file|files|out|download|attach|root|shot|scenario|folder|destination|json)($|-)/;

/**
 * Path-like flags reviewed at the pin and found not to be opened by the CLI on its own machine.
 * Each is `command --flag`, with why.
 */
const REVIEWED_NOT_LOCAL: Readonly<Record<string, string>> = {
  "artifacts unshare --file": "only identifies the shared artifact; the file is not read",
  "bot item comment --file": "handed to the target's runtime, which copies the file",
  "bot item set --file": "handed to the target's runtime, which copies the file",
  "cookie set --path": "the cookie's path attribute",
  "docs create --folder": "a Drive folder",
  "download --path": "written by the target's runtime (resolveRepoPathArgument)",
  "drive list --folder": "a Drive folder",
  "drive move --folder": "a Drive folder",
  "drive upload --folder": "a Drive folder",
  "emulator install --path": "read by the target's runtime (resolveRepoPathArgument)",
  "extension reload --path": "read by the target's runtime (resolveRepoPathArgument)",
  "file diff --path": "a worktree file the target's runtime opens",
  "file open --path": "a worktree file the target's runtime opens",
  "jira create --fields-json": "JSON text",
  "orchestration send --file": "handed to the target's runtime as a path",
  "orchestration send --files-modified": "text in the message payload",
  "orchestration send --report-path": "text in the message payload",
  "plugin dev load --dir": "a folder on the target's host (resolveHostPluginPath)",
  "plugin dev reload --dir": "a folder on the target's host (resolveHostPluginPath)",
  "plugin dev watch --dir":
    "a folder on the target's host; --check, which reads it here, Orca refuses remotely",
  "plugin dev watch --shot-panel": "a panel id",
  "plugin shot --scenario": "a scenario name",
  "profile state rollback --current-json": "a switch",
  "profile state rollback --latest-json": "a switch",
  "project setup-clone --destination": "a folder on the target's host (resolveRepoPathArgument)",
  "project setup-clone --folder-name": "a folder name on the target's host",
  "project setup-create --path": "a folder on the target's host (resolveRepoPathArgument)",
  "project setup-create --worktree-base-path": "a folder on the target's host",
  "project setup-existing-folder --path": "a folder on the target's host (resolveRepoPathArgument)",
  "project setup-update --path": "a folder on the target's host (resolveRepoPathArgument)",
  "project setup-update --worktree-base-path": "a folder on the target's host",
  "repo add --path": "a folder on the target's host (resolveRepoPathArgument)",
  "search --path": "filters indexed sessions by path",
  "serve --recipe-json": "a switch",
  "upload --files": "read by the target's runtime's page",
};

/** `command --flag`. */
function keyOf(command: string, flag: string): string {
  return `${command} --${flag}`;
}

/** True when the backend's pinning table refuses the flag on a paired call to `command`. */
function backendRefusesOnPaired(command: string, flag: string): boolean {
  try {
    applyCommandPinning(
      { candidates: [command], flags: { [flag]: "x" }, targetKind: "paired" },
      { operation: { surface: "cli", name: command } },
    );
    return false;
  } catch {
    return true;
  }
}

describe("LOCAL_PATH_FLAGS", () => {
  it("names only canonical commands and flags they accept", () => {
    const unknown = LOCAL_PATH_FLAGS.filter((row) => {
      const command = catalog.findCommand(row.command);
      return command?.name !== row.command || !command.flags.some((flag) => flag.name === row.flag);
    });

    expect(unknown).toEqual([]);
  });

  it("lists each flag once, by command then flag", () => {
    const keys = LOCAL_PATH_FLAGS.map((row) => keyOf(row.command, row.flag));

    expect(keys).toEqual([...new Set(keys)].sort());
  });

  it("classes every command with a flag the backend does not pin as self", () => {
    const lookup = getClassificationLookup();
    const unpinned = LOCAL_PATH_FLAGS.filter((row) => !isBackendPinnedFileFlag(row.flag));

    const notSelf = unpinned.filter(
      (row) => lookup.lookup({ surface: "cli", name: row.command }) !== "self",
    );

    expect(unpinned.length).toBeGreaterThan(0);
    expect(notSelf).toEqual([]);
  });

  it("reviews every path-like flag at the pin", () => {
    const listed = new Set(LOCAL_PATH_FLAGS.map((row) => keyOf(row.command, row.flag)));
    const pathLike = catalog.commands.flatMap((command) =>
      command.flags
        .filter((flag) => PATH_LIKE_FLAG.test(flag.name))
        .map((flag) => keyOf(command.name, flag.name)),
    );

    const unreviewed = pathLike.filter((key) => !listed.has(key) && !(key in REVIEWED_NOT_LOCAL));
    const stale = Object.keys(REVIEWED_NOT_LOCAL).filter((key) => !pathLike.includes(key));

    expect(unreviewed).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("finds the rows of one command", () => {
    const rows: readonly LocalPathFlag[] = findLocalPathFlags("gmail read");

    expect(rows.map((row) => `${row.flag}:${row.direction}`)).toEqual([
      "download:write",
      "out:write",
    ]);
    expect(findLocalPathFlags("status")).toEqual([]);
  });
});

describe("isBackendPinnedFileFlag", () => {
  it("agrees with the backend's pinning table for every local-path flag", () => {
    const disagreeing = LOCAL_PATH_FLAGS.filter(
      (row) => isBackendPinnedFileFlag(row.flag) !== backendRefusesOnPaired(row.command, row.flag),
    );

    expect(disagreeing).toEqual([]);
  });

  it("agrees with the backend's pinning table for every flag name at the pin", () => {
    const names = [
      ...new Set(catalog.commands.flatMap((command) => command.flags.map((flag) => flag.name))),
    ];

    const disagreeing = names.filter(
      (name) => isBackendPinnedFileFlag(name) !== backendRefusesOnPaired("status", name),
    );

    expect(names.length).toBeGreaterThan(0);
    expect(disagreeing).toEqual([]);
  });
});
