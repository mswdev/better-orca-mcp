import { describe, expect, it } from "vitest";
import type { RpcArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createPairedTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent, AuditSink } from "../audit-event.js";
import type { PolicyCall } from "../gate.js";
import { TIERS, type Tier, type TransportMode } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";

/**
 * Answering a chat's prompt, through the real gate over the checked-in classification: a question
 * answered with offered options and text is `message`, one that attaches a file is `write`, and an
 * approval is `exec`, at every tier and over both transports.
 */

/** An audit sink that keeps every event. */
class RecordingAuditSink implements AuditSink {
  readonly events: AuditEvent[] = [];

  async record(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}

/** The envelope every answer carries. */
const ENVELOPE = {
  sessionId: "session-1",
  clientOperationId: "1765432100000-0123456789abcdef0123456789abcdef",
  expectedRuntimeFence: 4,
  payloadFingerprint: "0".repeat(64),
};

/** The three calls this server's tools and a caller's own code can make. */
const CALLS = {
  plainQuestion: {
    method: "agentSession.respondToQuestion",
    params: {
      envelope: ENVELOPE,
      itemId: "item-1",
      expectedRevision: 2,
      answers: [{ questionId: "q1", optionIds: ["option-1"], other: "words" }],
    },
  },
  questionWithFile: {
    method: "agentSession.respondToQuestion",
    params: {
      envelope: ENVELOPE,
      itemId: "item-1",
      expectedRevision: 2,
      answers: [{ questionId: "q1", optionIds: [], attachments: ["/path/to/data"] }],
    },
  },
  approval: {
    method: "agentSession.respondToApproval",
    params: { envelope: ENVELOPE, itemId: "item-2", expectedRevision: 1, optionId: "allow" },
  },
} as const;

type CallName = keyof typeof CALLS;

/** `A` allowed; `T` refused for the tier. The same over stdio and HTTP: none of these is `self`. */
// biome-ignore format: aligned so the expectations read as a table
const EXPECTED: Readonly<Record<Tier, Readonly<Record<CallName, "A" | "T">>>> = {
  observe:        { plainQuestion: "T", questionWithFile: "T", approval: "T" },
  message:        { plainQuestion: "A", questionWithFile: "T", approval: "T" },
  "full-confirm": { plainQuestion: "A", questionWithFile: "A", approval: "A" },
  full:           { plainQuestion: "A", questionWithFile: "A", approval: "A" },
};

/** The class each call is decided by. */
const CLASS_OF: Readonly<Record<CallName, string>> = {
  plainQuestion: "message",
  questionWithFile: "write",
  approval: "exec",
};

/** A gate on the server's full tier, with a fake backend and a recording audit sink. */
function buildGate() {
  const backend = new FakeBackend(() => ({ ok: true }));
  const audit = new RecordingAuditSink();
  const config = createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: undefined,
  });
  const gate = new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config,
    router: backend,
    audit,
  });
  return { gate, backend, audit };
}

/** One call on a paired target, as `tool` makes it. */
function callOf(
  name: CallName,
  context: { tier: Tier; mode: TransportMode; tool: string },
): PolicyCall {
  const { method, params } = CALLS[name];
  return {
    auth: {
      scheme: context.mode === "http" ? "bearer" : "stdio",
      clientId: "client",
      tier: context.tier,
    },
    mode: context.mode,
    tool: context.tool,
    origin: context.tool === "orca_execute" ? "sandbox" : "tool",
    target: createPairedTarget({ name: "phone-target", environmentName: "environment-1" }),
    operation: parseOperationAddress(`rpc:${method}`),
    args: { kind: "rpc", params: params as RpcArgs["params"] },
  };
}

const CASES = (["stdio", "http"] as const).flatMap((mode) =>
  TIERS.flatMap((tier) =>
    (Object.keys(CALLS) as CallName[]).map((name) => ({
      mode,
      tier,
      name,
      expected: EXPECTED[tier][name],
    })),
  ),
);

describe("answering a chat's prompt through the gate", () => {
  it.each(CASES)("$mode, $tier tier, $name: $expected", async ({ mode, tier, name, expected }) => {
    const { gate, backend, audit } = buildGate();

    const execution = await gate.execute(callOf(name, { tier, mode, tool: "orca_agent_respond" }));

    expect(execution.decision?.allowed).toBe(expected === "A");
    expect(execution.decision?.operationClass).toBe(CLASS_OF[name]);
    expect(backend.requests).toHaveLength(expected === "A" ? 1 : 0);
    const decisions = audit.events.filter((event) => event.kind === "decision");
    expect(decisions.map((event) => event.decision.allowed)).toEqual([expected === "A"]);
  });

  it("decides the same through orca_run_write and orca_execute as through the tool", async () => {
    const tools = ["orca_agent_respond", "orca_run_write", "orca_execute"];
    const names = Object.keys(CALLS) as CallName[];

    const decisions = await Promise.all(
      tools.flatMap((tool) =>
        names.map(async (name) => {
          const execution = await buildGate().gate.execute(
            callOf(name, { tier: "message", mode: "http", tool }),
          );
          return `${tool} ${name} ${execution.decision?.allowed} ${execution.decision?.operationClass}`;
        }),
      ),
    );

    expect(decisions).toEqual(
      tools.flatMap((tool) => [
        `${tool} plainQuestion true message`,
        `${tool} questionWithFile false write`,
        `${tool} approval false exec`,
      ]),
    );
  });

  it("records no parameter value of an answer in the audit log, only top-level names", async () => {
    const { gate, audit } = buildGate();

    await gate.execute(
      callOf("plainQuestion", { tier: "message", mode: "http", tool: "orca_agent_respond" }),
    );

    const recorded = JSON.stringify(audit.events);
    expect(recorded).not.toContain("words");
    expect(recorded).not.toContain("option-1");
    expect(recorded).not.toContain("q1");
  });
});
