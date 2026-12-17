import { describe, expect, it } from "vitest";
import { DEFAULT_ORCA_BACKEND_ERROR_MESSAGES } from "../../../backend/errors.js";
import { loadCliFixture } from "../../../test-support/cli-fakes.js";
import {
  denied,
  FakePolicyGate,
  failed,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../../test-support/gate/gate-fakes.js";
import {
  checkTargetHealth,
  HEALTH_NOT_CHECKED_REASONS,
  NOT_ASKED_MESSAGE,
  STATUS_OPERATION,
} from "./target-health.js";

const PINNED_VERSION = "1.4.302";
const TIMEOUT_MS = 1000;
const CONCURRENCY = 7;

/** The `result` of a recorded `status` answer. */
function statusResult(name: string): unknown {
  return JSON.parse(loadCliFixture(name).stdout).result;
}

describe("checkTargetHealth", () => {
  it("reads each target's status, in order, through the gate as a status call", async () => {
    const gate = new FakePolicyGate((call) =>
      call.target.name === "up"
        ? succeeded(call, statusResult("status-paired"))
        : succeeded(call, statusResult("status-local-offline")),
    );
    const caller = {
      gate,
      auth: stdioAuth("observe"),
      mode: "stdio",
      tool: "orca_targets",
    } as const;

    const checks = await checkTargetHealth(caller, {
      targets: [pairedTarget("up"), pairedTarget("down")],
      timeoutMs: TIMEOUT_MS,
      pinnedVersion: PINNED_VERSION,
      concurrency: CONCURRENCY,
    });

    expect(gate.calls.map((call) => [call.operation, call.tool])).toEqual([
      [STATUS_OPERATION.address, "orca_targets"],
      [STATUS_OPERATION.address, "orca_targets"],
    ]);
    expect(checks).toEqual([
      {
        target: "up",
        checked: true,
        health: expect.objectContaining({
          reachable: true,
          authenticated: true,
          protocolCompatible: true,
        }),
      },
      {
        target: "down",
        checked: true,
        health: expect.objectContaining({
          reachable: false,
          error: expect.objectContaining({ code: "target_unreachable" }),
        }),
      },
    ]);
  });

  it("reads a failed status call as health, keeping only the error's code and message", async () => {
    const gate = new FakePolicyGate(() =>
      failed("target_unauthenticated", { orcaCode: "pairing_revoked" }),
    );
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "orca_targets" } as const;

    const [check] = await checkTargetHealth(caller, {
      targets: [pairedTarget("revoked")],
      timeoutMs: TIMEOUT_MS,
      pinnedVersion: PINNED_VERSION,
      concurrency: CONCURRENCY,
    });

    expect(check).toEqual({
      target: "revoked",
      checked: true,
      health: {
        target: "revoked",
        reachable: true,
        authenticated: false,
        error: {
          code: "target_unauthenticated",
          message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.target_unauthenticated,
        },
      },
    });
  });

  it("reads an answer this server dropped as reachable and authenticated, the error without Orca's code", async () => {
    const gate = new FakePolicyGate((call) =>
      call.target.name === "dropped"
        ? failed("internal", { orcaCode: "reply_too_large" })
        : failed("internal"),
    );
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "orca_targets" } as const;

    const checks = await checkTargetHealth(caller, {
      targets: [pairedTarget("dropped"), pairedTarget("broken")],
      timeoutMs: TIMEOUT_MS,
      pinnedVersion: PINNED_VERSION,
      concurrency: CONCURRENCY,
    });

    const error = { code: "internal", message: DEFAULT_ORCA_BACKEND_ERROR_MESSAGES.internal };
    expect(checks).toEqual([
      {
        target: "dropped",
        checked: true,
        health: { target: "dropped", reachable: true, authenticated: true, error },
      },
      {
        target: "broken",
        checked: true,
        health: { target: "broken", reachable: false, authenticated: false, error },
      },
    ]);
  });

  it("reports a denied status call as not checked, never as an unreachable target", async () => {
    const gate = new FakePolicyGate(() => denied("denied_by_pattern", "Denied by the operator."));
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "orca_targets" } as const;

    const checks = await checkTargetHealth(caller, {
      targets: [pairedTarget("guarded")],
      timeoutMs: TIMEOUT_MS,
      pinnedVersion: PINNED_VERSION,
      concurrency: CONCURRENCY,
    });

    expect(checks).toEqual([
      {
        target: "guarded",
        checked: false,
        reason: "denied_by_pattern",
        message: "Denied by the operator.",
      },
    ]);
  });

  it("reports a check this server never started as not asked, and Orca's own not-sent as unreachable", async () => {
    const gate = new FakePolicyGate((call) =>
      call.target.name === "queued"
        ? failed("timeout", { serverNeverStarted: true })
        : failed("target_unreachable", { orcaData: { requestSent: false } }),
    );
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "orca_targets" } as const;

    const checks = await checkTargetHealth(caller, {
      targets: [pairedTarget("queued"), pairedTarget("asleep")],
      timeoutMs: TIMEOUT_MS,
      pinnedVersion: PINNED_VERSION,
      concurrency: CONCURRENCY,
    });

    expect(checks[0]).toEqual({
      target: "queued",
      checked: false,
      reason: "not_asked",
      message: NOT_ASKED_MESSAGE,
    });
    expect(checks[1]).toMatchObject({
      checked: true,
      health: { reachable: false, error: { code: "target_unreachable" } },
    });
    expect(JSON.stringify(checks)).not.toMatch(/serverNeverStarted|requestSent/);
  });

  it("keeps the not-asked reason beside the gate's denial reasons, after them", () => {
    expect(HEALTH_NOT_CHECKED_REASONS.at(-1)).toBe("not_asked");
  });
});
