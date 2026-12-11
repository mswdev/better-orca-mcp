import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseOperationAddress } from "../../catalog/operation.js";
import {
  denied,
  FakePolicyGate,
  failed,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import type { PolicyCall, PolicyExecution } from "../gate.js";
import type { CuratedOperation } from "./curated-operation.js";
import { fanOutGated } from "./gated-fan-out.js";

const SHORT_TIMEOUT_MS = 20;
const OPERATION: CuratedOperation<{ n: number }> = {
  address: parseOperationAddress("cli:status"),
  positionals: [],
  flags: {},
  answer: z.object({ n: z.number() }),
};
const TARGETS = ["fast", "slow", "failing", "denied", "throwing"].map(pairedTarget);

/** Waits until the call's signal aborts, then answers `cancelled`, as the backend would. */
function answerWhenAborted(call: PolicyCall): Promise<PolicyExecution> {
  return new Promise((resolve) => {
    call.options?.signal?.addEventListener("abort", () => resolve(failed("cancelled")));
  });
}

/** A gate whose answer depends on the target's name. */
function mixedGate(): FakePolicyGate {
  return new FakePolicyGate((call) => {
    switch (call.target.name) {
      case "fast":
        return succeeded(call, { n: 1 });
      case "slow":
        return answerWhenAborted(call);
      case "failing":
        return failed("target_unreachable");
      case "denied":
        return denied("denied_by_pattern", "Denied by the operator.");
      default:
        throw new Error("unexpected failure with /path/to/secret");
    }
  });
}

describe("fanOutGated", () => {
  it("returns one outcome per target, in order, despite a slow, a failing, a denied and a throwing target", async () => {
    const gate = mixedGate();
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    const outcomes = await fanOutGated(caller, {
      targets: TARGETS,
      operation: OPERATION,
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    expect(outcomes).toEqual([
      { status: "succeeded", target: "fast", answer: { n: 1 } },
      {
        status: "failed",
        target: "slow",
        failure: {
          code: "timeout",
          message: `The target did not answer within ${SHORT_TIMEOUT_MS} ms.`,
          operation: OPERATION.address,
          retryable: true,
        },
      },
      {
        status: "failed",
        target: "failing",
        failure: {
          code: "target_unreachable",
          message: "The target's Orca could not be reached.",
          retryable: true,
        },
      },
      {
        status: "denied",
        target: "denied",
        operation: OPERATION.address,
        reason: "denied_by_pattern",
        message: "Denied by the operator.",
      },
      {
        status: "failed",
        target: "throwing",
        failure: {
          code: "internal",
          message: "The call to this target failed unexpectedly.",
          operation: OPERATION.address,
          retryable: false,
        },
      },
    ]);
  });

  it("cancels the slow target's call when its time is up", async () => {
    const gate = mixedGate();
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    await fanOutGated(caller, {
      targets: [pairedTarget("slow")],
      operation: OPERATION,
      timeoutMs: SHORT_TIMEOUT_MS,
    });

    expect(gate.calls[0]?.options?.signal?.aborted).toBe(true);
    expect(gate.calls[0]?.options?.timeoutMs).toBe(SHORT_TIMEOUT_MS);
  });

  it("passes the caller's own cancellation to every call", async () => {
    const gate = new FakePolicyGate(answerWhenAborted);
    const cancel = new AbortController();
    const caller = {
      gate,
      auth: stdioAuth(),
      mode: "stdio",
      tool: "test_tool",
      signal: cancel.signal,
    } as const;

    const pending = fanOutGated(caller, {
      targets: [pairedTarget("a"), pairedTarget("b")],
      operation: OPERATION,
      timeoutMs: 60_000,
    });
    cancel.abort();
    const outcomes = await pending;

    expect(outcomes.map((outcome) => outcome.status === "failed" && outcome.failure.code)).toEqual([
      "cancelled",
      "cancelled",
    ]);
  });

  it("passes the arguments to every call", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { n: 2 }));
    const operation = {
      ...OPERATION,
      flags: { limit: { kind: "value", pattern: /[0-9]+/ } },
    } as const;
    const caller = { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" } as const;

    await fanOutGated(caller, {
      targets: [pairedTarget("a"), pairedTarget("b")],
      operation,
      input: { flags: { limit: "7" } },
      timeoutMs: 1000,
    });

    expect(gate.calls.map((call) => call.args)).toEqual([
      { kind: "cli", positionals: [], flags: { limit: "7" } },
      { kind: "cli", positionals: [], flags: { limit: "7" } },
    ]);
  });
});
