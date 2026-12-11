import { describe, expect, it } from "vitest";
import { classifyCall } from "./arguments/call-class.js";
import { getClassificationLookup } from "./classification-lookup.js";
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
  it("is a read only when it waits for a window title, and needs exec to poll the app's tree", () => {
    const calls: DecidedCall[] = [
      {
        command: "computer wait",
        flags: { app: "Mail", "window-title": "Inbox" },
        expected: "read",
      },
      {
        command: "computer wait",
        flags: { app: "Mail", "window-title": "Inbox", session: "s1", timeout: "5000" },
        expected: "read",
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
