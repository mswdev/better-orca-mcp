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
