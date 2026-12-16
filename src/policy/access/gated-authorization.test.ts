import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import {
  FakeBackend,
  FakePolicyGate,
  pairedTarget,
  stdioAuth,
} from "../../test-support/gate/gate-fakes.js";
import { createPolicyConfig } from "../engine/policy-config.js";
import { AuditedPolicyGate } from "../engine/policy-gate.js";
import type { PolicyGate } from "../gate.js";
import type { Tier } from "../tier.js";
import { authorizeGated } from "./gated-authorization.js";
import type { GatedCaller } from "./gated-call.js";
import {
  MAIL_SUBJECT,
  ORCHESTRATION_SEND_OPERATION,
} from "./operations/messaging/orchestration-send.js";
import { TERMINAL_SEND_OPERATION } from "./operations/messaging/terminal-send.js";

const ALPHA = pairedTarget("alpha");

/** A caller of a gate at a tier. */
function callerFor(gate: PolicyGate, tier: Tier): GatedCaller {
  return { gate, auth: stdioAuth(tier), mode: "stdio", tool: "test_tool" };
}

/** The real gate at a tier, over a backend that records every request. */
function realGate(tier: Tier, backend: FakeBackend): AuditedPolicyGate {
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: tier,
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async () => undefined },
  });
}

describe("authorizeGated", () => {
  it("allows an exec operation at full, calling no backend", async () => {
    const backend = new FakeBackend(() => ({}));

    const decision = await authorizeGated(callerFor(realGate("full", backend), "full"), {
      target: ALPHA,
      operation: TERMINAL_SEND_OPERATION,
    });

    expect(decision).toEqual({ status: "allowed" });
    expect(backend.requests).toEqual([]);
  });

  it("denies an exec operation at message with the gate's reason, calling no backend", async () => {
    const backend = new FakeBackend(() => ({}));

    const decision = await authorizeGated(callerFor(realGate("message", backend), "message"), {
      target: ALPHA,
      operation: TERMINAL_SEND_OPERATION,
    });

    expect(decision).toMatchObject({
      status: "denied",
      target: "alpha",
      operation: { surface: "cli", name: "terminal send" },
      reason: "tier",
    });
    expect(backend.requests).toEqual([]);
  });

  it("asks the gate as a tool, for the caller's tool and transport", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("authorizing must not execute");
    });

    await authorizeGated(callerFor(gate, "full"), {
      target: ALPHA,
      operation: TERMINAL_SEND_OPERATION,
    });

    expect(gate.authorizations).toMatchObject([
      { tool: "test_tool", mode: "stdio", origin: "tool", target: ALPHA },
    ]);
  });

  it("keeps the caller's origin", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("authorizing must not execute");
    });
    const caller = { ...callerFor(gate, "full"), origin: "sandbox" as const };

    await authorizeGated(caller, { target: ALPHA, operation: TERMINAL_SEND_OPERATION });

    expect(gate.authorizations[0]?.origin).toBe("sandbox");
  });
});

describe("authorizeGated with the call's input", () => {
  const HANDLE = "term_00000000-0000-4000-8000-0000000000a2";
  const MAIL = { to: HANDLE, subject: MAIL_SUBJECT, body: "hello" };

  it("passes the arguments the input builds, so a plain send is a message", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("no call expected");
    });

    const decision = await authorizeGated(callerFor(gate, "message"), {
      target: ALPHA,
      operation: ORCHESTRATION_SEND_OPERATION,
      input: { flags: MAIL },
    });

    expect(decision).toEqual({ status: "allowed" });
    expect(gate.authorizations.map((request) => request.args)).toEqual([
      { kind: "cli", positionals: [], flags: MAIL },
    ]);
  });

  it("allows a plain send at message through the real gate, and refuses it without input", async () => {
    const backend = new FakeBackend(() => ({}));
    const caller = callerFor(realGate("message", backend), "message");
    const request = { target: ALPHA, operation: ORCHESTRATION_SEND_OPERATION };

    const withInput = await authorizeGated(caller, { ...request, input: { flags: MAIL } });
    const without = await authorizeGated(caller, request);

    expect(withInput).toEqual({ status: "allowed" });
    expect(without).toMatchObject({ status: "denied", reason: "tier" });
    expect(backend.requests).toEqual([]);
  });

  it("refuses input the operation does not accept as callGated would, without asking the gate", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("no call expected");
    });

    const decision = await authorizeGated(callerFor(gate, "full"), {
      target: ALPHA,
      operation: ORCHESTRATION_SEND_OPERATION,
      input: { flags: { ...MAIL, to: "dispatch:ctx_1" } },
    });

    expect(decision).toMatchObject({
      status: "failed",
      target: "alpha",
      failure: { code: "invalid_arguments", retryable: false },
    });
    expect(gate.authorizations).toEqual([]);
  });

  it("lets an error that is not about the input through", async () => {
    const broken = { ...ORCHESTRATION_SEND_OPERATION, flags: null } as never;
    const gate = new FakePolicyGate(() => {
      throw new Error("no call expected");
    });

    const decision = authorizeGated(callerFor(gate, "full"), {
      target: ALPHA,
      operation: broken,
      input: { flags: MAIL },
    });

    await expect(decision).rejects.toThrow(TypeError);
  });
});
