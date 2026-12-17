import { afterAll, describe, expect, it } from "vitest";
import type { OperationClass } from "../../catalog/operation.js";
import type { PolicyDenialReason } from "../../policy/gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import {
  connectExecuteWorld,
  type ExecuteWorld,
  executeScript,
} from "../../test-support/sandbox/execute-world.js";

/**
 * Every tier against a script that makes one call of every class, over both transports, through
 * the real policy gate. The expected decisions are written out from the tier table, not computed
 * from the gate's own matrix.
 */

/** Real workers start in tens of milliseconds; a whole test gets this long. */
const TEST_TIMEOUT_MS = 30_000;

/** One operation of each class, called with no arguments, which keeps its class. */
const OPERATION_OF_CLASS: Readonly<Record<OperationClass, string>> = {
  read: "cli:worktree list",
  message: "cli:agent send",
  write: "cli:chat rename",
  exec: "cli:terminal create",
  destructive: "cli:terminal close",
  admin: "cli:host name",
  self: "cli:agent hooks status",
};

const CLASSES = Object.keys(OPERATION_OF_CLASS) as OperationClass[];

/** `allowed`, or the reason the gate refuses. */
type Expected = "allowed" | PolicyDenialReason;

const ALLOWED: Expected = "allowed";
const TIER: Expected = "tier";

/** What each tier gets for each class over stdio. */
const OVER_STDIO: Readonly<Record<Tier, Readonly<Record<OperationClass, Expected>>>> = {
  observe: {
    read: ALLOWED,
    message: TIER,
    write: TIER,
    exec: TIER,
    destructive: TIER,
    admin: TIER,
    self: TIER,
  },
  message: {
    read: ALLOWED,
    message: ALLOWED,
    write: TIER,
    exec: TIER,
    destructive: TIER,
    admin: TIER,
    self: TIER,
  },
  "full-confirm": {
    read: ALLOWED,
    message: ALLOWED,
    write: ALLOWED,
    exec: ALLOWED,
    destructive: "sandbox_destructive",
    admin: ALLOWED,
    self: TIER,
  },
  full: {
    read: ALLOWED,
    message: ALLOWED,
    write: ALLOWED,
    exec: ALLOWED,
    destructive: ALLOWED,
    admin: ALLOWED,
    self: ALLOWED,
  },
};

/** Over HTTP the same, except that `self` is refused in every tier. */
function expectedFor(mode: TransportMode, tier: Tier, operationClass: OperationClass): Expected {
  if (mode === "http" && operationClass === "self") {
    return "self_over_http";
  }
  return OVER_STDIO[tier][operationClass];
}

/** Calls every operation, catching each refusal, and returns the error codes in order. */
const SCRIPT = `
  const operations = ${JSON.stringify(CLASSES.map((operationClass) => OPERATION_OF_CLASS[operationClass]))};
  const codes = [];
  for (const operation of operations) {
    try { await orca.run("alpha", operation); codes.push("ok"); } catch (error) { codes.push(error.code); }
  }
  return codes;`;

const CASES = (["stdio", "http"] as const).flatMap((mode) =>
  (Object.keys(OVER_STDIO) as Tier[]).map((tier) => ({ mode, tier })),
);

const opened: ExecuteWorld[] = [];

afterAll(async () => {
  for (const world of opened.splice(0)) {
    await world.connection.close();
  }
});

describe.each(CASES)("orca_execute over $mode at the $tier tier", ({ mode, tier }) => {
  it(
    "decides each call by its class, as a tool call would be decided",
    async () => {
      const world = await connectExecuteWorld({ mode, tier });
      opened.push(world);
      const expected = CLASSES.map((operationClass) => expectedFor(mode, tier, operationClass));

      const { output } = await executeScript(world, SCRIPT);

      expect(output?.untrusted.result).toEqual(
        expected.map((decision) => (decision === ALLOWED ? "ok" : "policy_denied")),
      );
      expect(output?.calls.map((call) => call.operationClass)).toEqual(CLASSES);
      expect(output?.calls.map((call) => call.reason ?? call.decision)).toEqual(expected);
      expect(world.backend.requests.map((request) => request.operation.name)).toEqual(
        CLASSES.filter((_, index) => expected[index] === ALLOWED).map((operationClass) =>
          OPERATION_OF_CLASS[operationClass].slice("cli:".length),
        ),
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe("orca_execute with a runtime method", () => {
  it(
    "refuses a destructive method at full-confirm as sandbox_destructive, running nothing",
    async () => {
      const world = await connectExecuteWorld({ mode: "stdio", tier: "full-confirm" });
      opened.push(world);
      const script = `
        try { await orca.run("alpha", "rpc:worktree.rm", { params: { worktree: "id:w" } }); return "ran"; }
        catch (error) { return error.code; }`;

      const { output } = await executeScript(world, script);

      expect(output?.untrusted.result).toBe("policy_denied");
      expect(output?.calls[0]).toMatchObject({
        operation: "rpc:worktree.rm",
        operationClass: "destructive",
        reason: "sandbox_destructive",
        untrusted: {
          arguments: ["alpha", "rpc:worktree.rm", { params: { worktree: "(not recorded)" } }],
        },
      });
      expect(world.backend.requests).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a read method with its params, and refuses a command's arguments on a method",
    async () => {
      const world = await connectExecuteWorld({ mode: "http", tier: "observe" });
      opened.push(world);
      const script = `
        await orca.run("alpha", "rpc:git.diff", { params: { worktree: "id:w", filePath: "a.ts" } });
        try { await orca.run("alpha", "rpc:git.diff", { flags: { json: true } }); }
        catch (error) { return error.code; }`;

      const { output } = await executeScript(world, script);

      expect(output?.untrusted.result).toBe("invalid_arguments");
      expect(world.backend.requests.map((request) => request.args)).toEqual([
        { kind: "rpc", params: { worktree: "id:w", filePath: "a.ts" } },
      ]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("orca_execute with a command's secret flag", () => {
  /** A fake password the report must never return. */
  const PASS = "FAKE-pass-value-41c7";
  const script = `
    try { await orca.run("alpha", "cli:set credentials", { flags: { user: "ann", pass: "${PASS}" } }); return "ran"; }
    catch (error) { return error.code; }`;
  const reported = ["alpha", "cli:set credentials", { flags: { user: "ann", pass: "[redacted]" } }];

  it(
    "reports an allowed call's secret flag as the marker, while the backend gets the value",
    async () => {
      const world = await connectExecuteWorld({ mode: "stdio", tier: "full" });
      opened.push(world);

      const { output } = await executeScript(world, script);

      expect(output?.calls[0]).toMatchObject({
        decision: "allowed",
        untrusted: { arguments: reported },
      });
      expect(JSON.stringify(output)).not.toContain(PASS);
      expect(JSON.stringify(world.backend.requests)).toContain(PASS);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reports a refused call's secret flag as the marker",
    async () => {
      const world = await connectExecuteWorld({ mode: "stdio", tier: "observe" });
      opened.push(world);

      const { output } = await executeScript(world, script);

      expect(output?.calls[0]).toMatchObject({
        reason: "tier",
        untrusted: { arguments: reported },
      });
      expect(JSON.stringify(output)).not.toContain(PASS);
      expect(world.backend.requests).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
