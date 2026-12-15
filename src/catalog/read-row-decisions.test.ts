import { describe, expect, it } from "vitest";
import { classifyCall } from "./arguments/call-class.js";
import { getClassificationLookup } from "./classification-lookup.js";
import { CLASSIFICATION_TABLE } from "./classification-table.js";
import type { OperationClass } from "./operation.js";

/** One call of a command and the class the checked-in table must give it. */
interface DecidedCall {
  readonly command: string;
  readonly flags: Readonly<Record<string, unknown>>;
  readonly expected: OperationClass;
}

/** The class the checked-in table gives one call of a command, on the target's own machine. */
function classOfCall(command: string, flags: Readonly<Record<string, unknown>>) {
  const operation = { surface: "cli", name: command } as const;
  const args = { positionals: [], flags, hasExecutionHost: false };
  return classifyCall(operation, args, { lookup: getClassificationLookup() });
}

/** Each call as `command flags -> class`, for a failure that names the call. */
function describeCalls(calls: readonly DecidedCall[], classOf: (call: DecidedCall) => unknown) {
  return calls.map(
    (call) => `${call.command} ${Object.keys(call.flags).join(",")} -> ${classOf(call)}`,
  );
}

/** Asserts that every call gets the class it is decided to get. */
function expectDecided(calls: readonly DecidedCall[]): void {
  const actual = describeCalls(calls, (call) => classOfCall(call.command, call.flags));

  expect(actual).toEqual(describeCalls(calls, (call) => call.expected));
}

describe("computer wait", () => {
  it("needs exec whatever it waits for: a window title reads under desktop control, text polls the app's tree", () => {
    const calls: DecidedCall[] = [
      {
        command: "computer wait",
        flags: { app: "Mail", "window-title": "Inbox" },
        expected: "exec",
      },
      {
        command: "computer wait",
        flags: { app: "Mail", "window-title": "Inbox", session: "s1", timeout: "5000" },
        expected: "exec",
      },
      { command: "computer wait", flags: { app: "Mail", text: "e" }, expected: "exec" },
      { command: "computer wait", flags: { app: "Mail", enabled: "Send" }, expected: "exec" },
    ];

    expectDecided(calls);
  });
});

describe("orchestration worker-list", () => {
  it("is a read, but --terminal-state, which can make the runtime keep a paging snapshot, is not", () => {
    const calls: DecidedCall[] = [
      { command: "orchestration worker-list", flags: {}, expected: "read" },
      { command: "orchestration worker-list", flags: { limit: "10", run: "r1" }, expected: "read" },
      {
        command: "orchestration worker-list",
        flags: { "terminal-state": "live" },
        expected: "write",
      },
    ];

    expectDecided(calls);
  });
});

describe("commands that are not reads", () => {
  it("class linear issue as admin, with or without its section flags, and agent models as exec", () => {
    const calls: DecidedCall[] = [
      { command: "linear issue", flags: { id: "ENG-1" }, expected: "admin" },
      {
        command: "linear issue",
        flags: { id: "ENG-1", comments: true, children: true, depth: "2" },
        expected: "admin",
      },
      { command: "agent models", flags: { agent: "claude" }, expected: "exec" },
    ];

    expectDecided(calls);
  });
});

describe("reads the target forwards to what it fronts", () => {
  it("stay reads: a workspace or dispatch the target owns, and the paired servers' bot rosters", () => {
    const calls: DecidedCall[] = [
      {
        command: "agent installed",
        flags: { worktree: "id:repo-1::/path/to/data" },
        expected: "read",
      },
      { command: "orchestration worker-read", flags: { dispatch: "ctx_0001" }, expected: "read" },
      { command: "orchestration worker-show", flags: { dispatch: "ctx_0001" }, expected: "read" },
      { command: "bot list", flags: {}, expected: "read" },
    ];

    expectDecided(calls);
  });
});

/** The decision a forwarded read's reason must state, so a reviewer sees it was decided. */
const FRONTS_DECISION = "a target is an Orca runtime and what it fronts";

/** The reasons that must state it: a flag's reason, or the row's own for a row with no flag. */
const FORWARDED_READS: readonly { readonly operation: string; readonly flag?: string }[] = [
  { operation: "cli:agent installed", flag: "worktree" },
  { operation: "cli:orchestration worker-read", flag: "dispatch" },
  { operation: "cli:orchestration worker-show", flag: "dispatch" },
  { operation: "cli:bot list" },
];

/** The reason a forwarded read's decision is written in. */
function reasonOf(read: (typeof FORWARDED_READS)[number]): string | undefined {
  const row = CLASSIFICATION_TABLE.find((candidate) => candidate.operation === read.operation);
  if (read.flag === undefined) {
    return row?.reason;
  }
  return row?.argumentRule?.plainFlags.find((flag) => flag.name === read.flag)?.reason;
}

describe("the reasons of reads the target forwards", () => {
  it("say that a target is an Orca runtime and what it fronts", () => {
    const missing = FORWARDED_READS.filter((read) => !reasonOf(read)?.includes(FRONTS_DECISION));

    expect(missing).toEqual([]);
  });
});
