import { describe, expect, it } from "vitest";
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
import { TERMINAL_SEND_OPERATION } from "./operations/messaging/terminal-send.js";

const ALPHA = pairedTarget("alpha");

/** A caller of a gate at a tier. */
function callerFor(gate: PolicyGate, tier: Tier): GatedCaller {
  return { gate, auth: stdioAuth(tier), mode: "stdio", tool: "test_tool" };
}

/** The real gate at a tier, over a backend that records every request. */
function realGate(tier: Tier, backend: FakeBackend): AuditedPolicyGate {
  return new AuditedPolicyGate({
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
