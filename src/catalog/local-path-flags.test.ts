import { describe, expect, it } from "vitest";
import { planCliCall } from "../backend/cli/routed/call-plan.js";
import { applyCommandPinning } from "../backend/cli/routed/command-pinning.js";
import { createPairedTarget } from "../fleet/target.js";
import { BACKEND_REFUSED_COMMANDS } from "./backend-handling.js";
import { isSelfOperation } from "./classification-lookup.js";
import { getCliCatalog } from "./cli-catalog.js";
import {
  findLocalPathFlags,
  isBackendPinnedFileFlag,
  LOCAL_PATH_FLAGS,
  type LocalPathFlag,
} from "./local-path-flags.js";

const catalog = getCliCatalog();
const PAIRED = createPairedTarget({ name: "paired", environmentName: "Paired Server" });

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

/** True when the backend plans a paired call to `command` with these positionals and no flags. */
function plansOnPaired(command: string, positionals: readonly string[]): boolean {
  const operation = { surface: "cli", name: command } as const;
  const args = { kind: "cli", positionals, flags: {} } as const;
  try {
    planCliCall({ target: PAIRED, operation, args }, isSelfOperation);
    return true;
  } catch {
    return false;
  }
}

/**
 * True when the backend's pinning table refuses a paired call to `command` with these flags and
 * positionals.
 */
function pinRefusesOnPaired(
  command: string,
  args: { readonly flags?: Readonly<Record<string, string>>; readonly positionals?: string[] },
): boolean {
  const words = [...command.split(" "), ...(args.positionals ?? [])];
  try {
    applyCommandPinning(
      {
        candidates: words.map((_, index) => words.slice(0, index + 1).join(" ")),
        words,
        flags: args.flags ?? {},
        targetKind: "paired",
      },
      { operation: { surface: "cli", name: command } },
    );
    return false;
  } catch {
    return true;
  }
}

/** True when the backend's pinning table refuses the flag on a paired call to `command`. */
function backendRefusesOnPaired(command: string, flag: string): boolean {
  return pinRefusesOnPaired(command, { flags: { [flag]: "x" } });
}

/** The positionals that reach a row's flag by position, or undefined when it has no such form. */
function positionalsReaching(row: LocalPathFlag): string[] | undefined {
  const names = catalog.findCommand(row.command)?.positionals ?? [];
  const index = names.indexOf(row.flag);
  return index < 0 ? undefined : names.slice(0, index + 1).map(() => "a.txt");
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

  it("is pinned by the backend on a paired target, by flag and by position", () => {
    const byFlag = LOCAL_PATH_FLAGS.filter((row) => !backendRefusesOnPaired(row.command, row.flag));
    const byPosition = LOCAL_PATH_FLAGS.filter((row) => {
      const positionals = positionalsReaching(row);
      return positionals !== undefined && !pinRefusesOnPaired(row.command, { positionals });
    });

    expect(byFlag).toEqual([]);
    expect(byPosition).toEqual([]);
  });

  it("is allowed by the backend's pin on the local target, where this machine is the target", () => {
    // A command refused on every call (`serve`) is refused here too; its rows still say what it opens.
    const runnable = LOCAL_PATH_FLAGS.filter(
      (row) => !BACKEND_REFUSED_COMMANDS.includes(row.command),
    );

    const refusedHere = runnable.filter((row) => {
      try {
        applyCommandPinning(
          {
            candidates: [row.command],
            words: row.command.split(" "),
            flags: { [row.flag]: "x" },
            targetKind: "local",
          },
          { operation: { surface: "cli", name: row.command } },
        );
        return false;
      } catch {
        return true;
      }
    });

    expect(refusedHere).toEqual([]);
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

describe("the positional form of a local-path flag", () => {
  it("is refused on a paired target for every command that takes one", () => {
    const positional = LOCAL_PATH_FLAGS.filter((row) =>
      catalog.findCommand(row.command)?.positionals.includes(row.flag),
    );

    const planned = positional.filter((row) => {
      const names = catalog.findCommand(row.command)?.positionals ?? [];
      const values = names.slice(0, names.indexOf(row.flag) + 1).map(() => "a.txt");
      return plansOnPaired(row.command, values);
    });

    expect(positional.map((row) => `${row.command} --${row.flag}`)).toEqual([
      "artifacts share --file",
      "artifacts update --file",
      "bot import read --path",
      "drive upload --path",
      "google client import --file",
      "plugin check --dir",
      "plugin create --dir",
      "plugin inspect --path",
      "plugin release-entry --path",
      "plugin test --dir",
      "plugin types --dir",
      "plugin validate --path",
    ]);
    expect(planned).toEqual([]);
  });
});

describe("isBackendPinnedFileFlag", () => {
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
