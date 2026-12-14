import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import {
  denied,
  FakePolicyGate,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../../test-support/gate/gate-fakes.js";
import type { PolicyGate } from "../../gate.js";
import { CURATED_ANSWER_LIMIT_BYTES, type GatedCaller } from "../gated-call.js";
import {
  authorizeRuntimeGated,
  callRuntimeGated,
  type RuntimeOperation,
} from "./runtime-operation.js";

const TARGET = pairedTarget("alpha");
const TIMEOUT_MS = 1234;

/** A method that takes a name and an optional note, and answers with a count. */
const COUNT: RuntimeOperation<{ name: string; note?: string }, { count: number }> = {
  address: parseOperationAddress("rpc:test.count"),
  params: z.strictObject({ name: z.string().max(8), note: z.string().optional() }),
  answer: z.object({ count: z.number() }),
};

/** A caller for the given gate. */
function callerFor(gate: PolicyGate, extra: Partial<GatedCaller> = {}): GatedCaller {
  return { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool", ...extra };
}

describe("callRuntimeGated", () => {
  it("sends the parameters as JSON, with the caller's signal and timeout, and reads the answer", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { count: 3, extra: true }));
    const signal = new AbortController().signal;

    const outcome = await callRuntimeGated(callerFor(gate, { signal }), {
      target: TARGET,
      operation: COUNT,
      params: { name: "a", note: undefined },
      timeoutMs: TIMEOUT_MS,
    });

    expect(outcome).toMatchObject({ status: "succeeded", answer: { count: 3 } });
    expect(gate.calls).toHaveLength(1);
    expect(gate.calls[0]).toMatchObject({
      tool: "test_tool",
      origin: "tool",
      operation: COUNT.address,
      args: { kind: "rpc", params: { name: "a" } },
      options: { outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES, timeoutMs: TIMEOUT_MS, signal },
    });
    expect(gate.calls[0]?.args).toEqual({ kind: "rpc", params: { name: "a" } });
  });

  it("refuses parameters outside the schema before the gate, naming paths and never values", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { count: 1 }));
    const params = { name: "much-too-long-secret-value", other: 1 } as unknown as { name: string };

    const outcome = await callRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
      params,
    });

    expect(outcome).toMatchObject({
      status: "failed",
      target: "alpha",
      failure: { code: "invalid_arguments", retryable: false, operation: COUNT.address },
    });
    const message = outcome.status === "failed" ? outcome.failure.message : "";
    expect(message).toBe("The parameters for rpc:test.count do not fit at: name, params.");
    expect(gate.calls).toEqual([]);
  });

  it("reports an answer outside its schema as unexpected", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { count: "three" }));

    const outcome = await callRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
      params: { name: "a" },
    });

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "unexpected_answer" } });
  });

  it("passes the gate's denial on", async () => {
    const gate = new FakePolicyGate(() => denied("tier", "Not at this tier."));

    const outcome = await callRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
      params: { name: "a" },
    });

    expect(outcome).toMatchObject({ status: "denied", reason: "tier" });
  });
});

describe("authorizeRuntimeGated", () => {
  it("asks with the parameters when given, as Orca would receive them", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, {}));

    const authorization = await authorizeRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
      params: { name: "a", note: undefined },
    });

    expect(authorization).toEqual({ status: "allowed" });
    expect(gate.authorizations[0]).toMatchObject({
      operation: COUNT.address,
      args: { kind: "rpc", params: { name: "a" } },
    });
    expect(gate.calls).toEqual([]);
  });

  it("asks with no arguments when the parameters are not known", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, {}));

    await authorizeRuntimeGated(callerFor(gate), { target: TARGET, operation: COUNT });

    expect(gate.authorizations[0]).not.toHaveProperty("args");
  });

  it("refuses parameters outside the schema without asking", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, {}));
    const params = { name: 7 } as unknown as { name: string };

    const authorization = await authorizeRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
      params,
    });

    expect(authorization).toMatchObject({
      status: "failed",
      failure: { code: "invalid_arguments" },
    });
    expect(gate.authorizations).toEqual([]);
  });

  it("returns the gate's denial with its reason", async () => {
    const decide = () => ({ allowed: false, reason: "tier", message: "No." }) as const;
    const gate = new FakePolicyGate((call) => succeeded(call, {}), decide);

    const authorization = await authorizeRuntimeGated(callerFor(gate), {
      target: TARGET,
      operation: COUNT,
    });

    expect(authorization).toEqual({
      status: "denied",
      target: "alpha",
      operation: COUNT.address,
      reason: "tier",
      message: "No.",
    });
  });
});
