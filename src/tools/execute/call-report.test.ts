import { describe, expect, it } from "vitest";
import { MAX_ERROR_MESSAGE_LENGTH } from "../../policy/access/untrusted-text.js";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import { toExecuteCall } from "./call-report.js";

/** A fake pairing link, as a script might copy it out of a terminal. */
const PAIRING_LINK = "orca://pair?code=fake-pairing-code-123";

describe("toExecuteCall", () => {
  it("lifts the noted facts out, rounds times and redacts arguments at the strict level", () => {
    const record: HostCallRecord = {
      sequence: 3,
      function: "run",
      arguments: ["alpha", "cli:worktree list", { flags: { token: "fake-secret-value" } }],
      status: "refused",
      startedAfterMs: 10.6,
      durationMs: 2.2,
      error: { code: "policy_denied", message: "No." },
      note: {
        target: "alpha",
        operation: "cli:worktree list",
        operationClass: "write",
        decision: "denied",
        reason: "tier",
        orcaCode: "worktree_not_found",
      },
    };

    const call = toExecuteCall(record);

    expect(call).toEqual({
      sequence: 3,
      function: "run",
      status: "refused",
      target: "alpha",
      operation: "cli:worktree list",
      operationClass: "write",
      decision: "denied",
      reason: "tier",
      orcaCode: "worktree_not_found",
      error: { code: "policy_denied", message: "No." },
      startedAfterMs: 11,
      durationMs: 2,
      untrusted: { arguments: ["alpha", "cli:worktree list", { flags: { token: "[redacted]" } }] },
    });
  });

  it("reports a runtime method's parameters by name only, as the audit log keeps them", () => {
    const params = JSON.parse('{"user": "u", "pass": "fake-sentinel", "__proto__": 1}');
    const recordOf = (args: HostCallRecord["arguments"], fn: HostCallRecord["function"] = "run") =>
      ({
        sequence: 1,
        function: fn,
        arguments: args,
        status: "running",
        startedAfterMs: 0,
      }) as const;

    const run = toExecuteCall(recordOf(["alpha", "rpc:browser.setCredentials", { params }]));
    const plain = toExecuteCall(recordOf(["alpha", "rpc:status.get", { params: [1] }]));
    const search = toExecuteCall(recordOf(["git", { params: { a: 1 } }], "search"));

    expect(run.untrusted?.arguments[2]).toEqual(
      JSON.parse(
        '{"params": {"user": "(not recorded)", "pass": "(not recorded)", "__proto__": "(not recorded)"}}',
      ),
    );
    expect(JSON.stringify(run)).not.toContain("fake-sentinel");
    expect(plain.untrusted?.arguments[2]).toEqual({ params: [1] });
    expect(toExecuteCall(recordOf(["alpha", "cli:x", "y"])).untrusted?.arguments[2]).toBe("y");
    expect(search.untrusted?.arguments[1]).toEqual({ params: { a: 1 } });
  });

  describe("a command's secret flags", () => {
    const PASS = "FAKE-pass-value";
    const runOf = (args: HostCallRecord["arguments"]) =>
      toExecuteCall({
        sequence: 1,
        function: "run",
        arguments: args,
        status: "running",
        startedAfterMs: 0,
      }).untrusted?.arguments;

    it("reports each value as the marker, in every form, and every other argument as given", () => {
      const args = { positionals: ["--pass", PASS], flags: { user: "ann", pass: [PASS] } };

      const reported = runOf(["alpha", "cli:set credentials", args]);

      expect(reported).toEqual([
        "alpha",
        "cli:set credentials",
        { positionals: ["--pass", "[redacted]"], flags: { user: "ann", pass: ["[redacted]"] } },
      ]);
    });

    it("reads a known prefix of a name that carries a positional, as the audit record does", () => {
      const args = { flags: { bot: "b-1", finish: PASS } };

      const reported = runOf(["alpha", "cli:bot tools connect github", args]);

      expect(reported?.[2]).toEqual({ flags: { bot: "b-1", finish: "[redacted]" } });
    });

    it("reads command words given as positionals, as the audit record does", () => {
      const reported = runOf([
        "alpha",
        "cli:set",
        { positionals: ["credentials"], flags: { pass: PASS } },
      ]);

      expect(reported?.[2]).toEqual({
        positionals: ["credentials"],
        flags: { pass: "[redacted]" },
      });
    });

    it("replaces whole the positionals and flags of arguments that do not read as a command's", () => {
      const args = JSON.parse(
        `{"positionals": ["--pass", "${PASS}", 1], "flags": {"__proto__": "x"}, "extra": 2}`,
      );

      const reported = runOf(["alpha", "cli:set credentials", args]);

      expect(reported?.[2]).toEqual({ positionals: "[redacted]", flags: "[redacted]", extra: 2 });
    });

    it("leaves a command without secret flags, and arguments that are not an object, as given", () => {
      const flags = { pass: PASS };

      expect(runOf(["alpha", "cli:worktree list", { flags }])?.[2]).toEqual({ flags });
      expect(runOf(["alpha", "cli:set credentials"])).toEqual(["alpha", "cli:set credentials"]);
      expect(runOf(["alpha", "cli:set credentials", {}])?.[2]).toEqual({});
    });
  });

  it("drops noted values it does not know, and fields that are not text", () => {
    const record: HostCallRecord = {
      sequence: 1,
      function: "run",
      status: "succeeded",
      startedAfterMs: 0,
      durationMs: 1,
      note: { operationClass: "superuser", decision: "maybe", reason: "whim", target: 7 },
    };

    expect(toExecuteCall(record)).toEqual({
      sequence: 1,
      function: "run",
      status: "succeeded",
      startedAfterMs: 0,
      durationMs: 1,
    });
  });

  it("reports a running call with no duration, no note and its arguments as asked", () => {
    const record: HostCallRecord = {
      sequence: 2,
      function: "run",
      arguments: ["beta", PAIRING_LINK],
      status: "running",
      startedAfterMs: 5,
    };

    const call = toExecuteCall(record);

    expect(call).toEqual({
      sequence: 2,
      function: "run",
      status: "running",
      startedAfterMs: 5,
      untrusted: { arguments: ["beta", "[redacted]"] },
    });
  });

  it("bounds an error message", () => {
    const record: HostCallRecord = {
      sequence: 1,
      function: "targets",
      status: "failed",
      startedAfterMs: 0,
      durationMs: 0,
      error: { code: "internal", message: "x".repeat(MAX_ERROR_MESSAGE_LENGTH * 2) },
    };

    expect(toExecuteCall(record).error?.message.length).toBe(MAX_ERROR_MESSAGE_LENGTH);
  });
});
