import { describe, expect, it } from "vitest";
import { classifyCall } from "./arguments/call-class.js";
import { getClassificationLookup } from "./classification-lookup.js";
import type { ClassificationEntry } from "./classification-row.js";
import { CLASSIFICATION_TABLE } from "./classification-table.js";
import { getCliCatalog } from "./cli-catalog.js";
import { type OperationClass, parseOperationAddress } from "./operation.js";

const catalog = getCliCatalog();

/**
 * Flag names that sound like they destroy something, or lift a guard that stops it. A word matches
 * at the start of the name or after a `-`, with anything after it, so `--removed` and
 * `--allow-system-shortcut` match as `--remove` and `--allow` do.
 */
const DESTROYING_FLAG =
  /(^|-)(force|delete|remove|prune|purge|hard|reset|overwrite|yes|discard|clean|kill|wipe|drop|clear|allow|unsafe|skip|bypass|no-confirm)/;

/** A reason names the Orca source it was checked against: a TypeScript file. */
const NAMES_ORCA_SOURCE = /[A-Za-z0-9_-]+\.ts\b/;

/**
 * Destroying-sounding flags reviewed at the pin and found to destroy nothing that cannot be
 * recovered, on rows that are neither `destructive` nor `self`. Each is `command --flag`, with why.
 */
const REVIEWED_NOT_DESTROYING: Readonly<Record<string, string>> = {
  "bot item cancel --force":
    "Cancels despite a linked open PR, live worker or wait (bots-items-close-guard.ts:25-27); the close stops and deletes nothing, cleanup still holds that work, and the item can be reopened (bot-items-writes.ts:69-97; workspace-cleanup-bot-holds.ts:225-261; bot-items-tables.ts:180-197).",
  "bot item done --force":
    "Closes despite a linked open PR, live worker or wait (bots-items-close-guard.ts:25-27); the close stops and deletes nothing, cleanup still holds that work, and the item can be reopened (bot-items-writes.ts:69-97; workspace-cleanup-bot-holds.ts:225-261; bot-items-tables.ts:180-197).",
  "bot item set --force":
    "Only with --status done or canceled (bot-items-edits.ts:233-238), as `bot item done --force` and `bot item cancel --force`: nothing is stopped or deleted, and the item can be reopened (bot-items-tables.ts:180-197).",
  "browser identity set --reset":
    "Overwrites unreadable or newer identity data only after backing it up, and refuses when the backup fails (browser-identity-mode-store.ts:43-53,106-135).",
  "gmail label --remove":
    "Takes existing labels off mail, which --add puts back; Trash and Spam are refused (google-gmail-write.ts:198-200,238-277).",
  "orchestration run-show --removed":
    "A read filter that also lists the work removed from the Run; it removes nothing (src/cli/orchestration/runs/run-handlers.ts:119).",
  "slack pin --remove":
    "Unpins the message, which pinning again undoes (src/cli/slack/slack-action-args.ts:141-142); the action runs in Orca Cloud, not traced further.",
  "slack react --remove":
    "Takes the bot's own reaction off, which reacting again undoes (src/cli/slack/slack-action-args.ts:122-126); the action runs in Orca Cloud, not traced further.",
};

/** `command --flag`. */
function keyOf(command: string, flag: string): string {
  return `${command} --${flag}`;
}

/** Whether a row's class already covers anything its flags can destroy, or is never served. */
function isExempt(row: ClassificationEntry): boolean {
  return row.operationClass === "destructive" || row.operationClass === "self";
}

/** Each destroying-sounding flag of a row that is not exempt, by canonical `command --flag`. */
function destroyingFlagsOf(row: ClassificationEntry): string[] {
  const command = catalog.findCommand(parseOperationAddress(row.operation).name);
  if (command === undefined || isExempt(row)) {
    return [];
  }
  return command.flags
    .filter((flag) => DESTROYING_FLAG.test(flag.name))
    .filter((flag) => !row.argumentRule?.otherFlags.some((other) => other.name === flag.name))
    .map((flag) => keyOf(command.name, flag.name));
}

describe("destroying-sounding flags", () => {
  const unsorted = [...new Set(CLASSIFICATION_TABLE.flatMap(destroyingFlagsOf))];

  it("are each sorted into a rule's otherFlags or reviewed, on every row not destructive or self", () => {
    const unreviewed = unsorted.filter((key) => !(key in REVIEWED_NOT_DESTROYING));

    expect(unsorted.length).toBeGreaterThan(0);
    expect(unreviewed).toEqual([]);
  });

  it("keep no review for a flag that is gone, sorted, or on a destructive or self row", () => {
    const stale = Object.keys(REVIEWED_NOT_DESTROYING).filter((key) => !unsorted.includes(key));

    expect(stale).toEqual([]);
  });

  it("are reviewed with a one-line reason that names the Orca source", () => {
    const unexplained = Object.entries(REVIEWED_NOT_DESTROYING).filter(
      ([, reason]) => reason.includes("\n") || !NAMES_ORCA_SOURCE.test(reason),
    );

    expect(unexplained.map(([key]) => key)).toEqual([]);
  });

  it("are found by name at the start of a word, whatever follows", () => {
    const names = [
      "force",
      "removed",
      "hard-reset",
      "allow-system-shortcut",
      "skip-checks",
      "no-confirm",
    ];

    const matched = names.filter((name) => DESTROYING_FLAG.test(name));

    expect(matched).toEqual(names);
    expect(DESTROYING_FLAG.test("enforce")).toBe(false);
  });
});

/** The computer actions that send a key, whose guard against system shortcuts a flag lifts. */
const KEY_ACTIONS: readonly string[] = ["computer hotkey", "computer press-key"];

/** The class the checked-in table gives one call of a command. */
function classOfCall(
  command: string,
  flags: Readonly<Record<string, unknown>>,
  hasExecutionHost = false,
): OperationClass | undefined {
  const operation = { surface: "cli", name: command } as const;
  const args = { positionals: [], flags, hasExecutionHost };
  return classifyCall(operation, args, { lookup: getClassificationLookup() });
}

describe("a computer key action", () => {
  const ordinary = { app: "Finder", key: "cmd+c", "window-index": "0", "no-screenshot": true };

  it("stays exec with the flags of an ordinary key press", () => {
    const classes = KEY_ACTIONS.map((command) => classOfCall(command, ordinary));

    expect(classes).toEqual(["exec", "exec"]);
  });

  it("needs destructive when it lifts Orca's guard against system shortcuts", () => {
    const flags = { ...ordinary, "allow-system-shortcut": true };

    const classes = KEY_ACTIONS.map((command) => classOfCall(command, flags));

    expect(classes).toEqual(["destructive", "destructive"]);
  });

  it("needs destructive when it names an execution host, which Orca refuses for it anyway", () => {
    const classes = KEY_ACTIONS.map((command) => classOfCall(command, ordinary, true));

    expect(classes).toEqual(["destructive", "destructive"]);
  });
});
