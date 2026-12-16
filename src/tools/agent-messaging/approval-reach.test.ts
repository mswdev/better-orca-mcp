import { afterAll, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import {
  FakeBackend,
  FakeTargetRegistry,
  pairedTarget,
} from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import {
  connectExecuteWorld,
  type ExecuteWorld,
  executeScript,
} from "../../test-support/sandbox/execute-world.js";
import { ORCA_RUN_WRITE_TOOL } from "../catalog/orca-run-write.js";

/**
 * A chat's approval can be answered only through orca_agent_respond, which reads it again and
 * allows only what it showed whole. The catalog tools reach every other runtime method, so these
 * tests call the approval method through `orca_run_write` and a script's `orca.run` with the real
 * gate, at the tiers that run `exec`, and expect one audited refusal with nothing run.
 */

/** Real sandbox workers start in tens of milliseconds; a whole test gets this long. */
const TEST_TIMEOUT_MS = 30_000;

const APPROVAL_METHOD = "rpc:agentSession.respondToApproval";
const QUESTION_METHOD = "rpc:agentSession.respondToQuestion";

/** An approval's answer, as a client would write it: well formed, so only the tool check refuses. */
const APPROVAL_PARAMS = {
  envelope: {
    sessionId: "session-1",
    clientOperationId: "1765432100000-0123456789abcdef0123456789abcdef",
    expectedRuntimeFence: 1,
    payloadFingerprint: "0".repeat(64),
  },
  itemId: "item-1",
  expectedRevision: 1,
  optionId: "allow",
};

/** A question's plain answer. */
const QUESTION_PARAMS = {
  envelope: APPROVAL_PARAMS.envelope,
  itemId: "item-2",
  expectedRevision: 1,
  answers: [{ questionId: "q1", optionIds: ["q1:choice-1"] }],
};

const CASES = (["stdio", "http"] as const).flatMap((mode) =>
  (["full", "full-confirm"] as const).map((tier) => ({ mode, tier })),
);

/** A real gate over a fake backend at the server's full tier, with the audit events it records. */
function buildWorld() {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(() => ({ ok: true }));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  return { gate, backend, events, targets: new FakeTargetRegistry([pairedTarget("alpha")]) };
}

/** Calls orca_run_write once at a tier over a mode. */
async function runWrite(
  world: ReturnType<typeof buildWorld>,
  context: { tier: Tier; mode: TransportMode },
  call: { operation: string; params: Record<string, unknown> },
) {
  const setup = { tools: [ORCA_RUN_WRITE_TOOL], ...world, ...context };
  return callToolOnce(setup, "orca_run_write", { target: "alpha", ...call });
}

/** The gate's decisions in the audit log, as `<tool> <reason or allowed>`. */
function decisionsIn(events: readonly AuditEvent[]): string[] {
  return events.flatMap((event) =>
    event.kind === "decision"
      ? [`${event.call.tool} ${event.decision.allowed ? "allowed" : event.decision.reason}`]
      : [],
  );
}

const opened: ExecuteWorld[] = [];

afterAll(async () => {
  for (const world of opened.splice(0)) {
    await world.connection.close();
  }
});

describe.each(CASES)("a chat's approval over $mode at the $tier tier", ({ mode, tier }) => {
  it("is refused to orca_run_write, naming orca_agent_respond, audited, with nothing run", async () => {
    const world = buildWorld();

    const result = await runWrite(
      world,
      { tier, mode },
      { operation: APPROVAL_METHOD, params: APPROVAL_PARAMS },
    );

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "tool_only_method",
      operation: APPROVAL_METHOD,
    });
    expect(errorOf(result).message).toContain("Call orca_agent_respond instead.");
    expect(decisionsIn(world.events)).toEqual(["orca_run_write tool_only_method"]);
    expect(world.backend.requests).toEqual([]);
  });

  it(
    "is refused to a script's orca.run, audited, with nothing run",
    async () => {
      const world = await connectExecuteWorld({ mode, tier });
      opened.push(world);
      const script = `
        try { await orca.run("alpha", "${APPROVAL_METHOD}", { params: ${JSON.stringify(APPROVAL_PARAMS)} }); return "ran"; }
        catch (error) { return error.code; }`;

      const { output } = await executeScript(world, script);

      expect(output?.untrusted.result).toBe("policy_denied");
      expect(output?.calls[0]).toMatchObject({
        operation: APPROVAL_METHOD,
        reason: "tool_only_method",
      });
      expect(decisionsIn(world.audit)).toEqual(["orca_execute tool_only_method"]);
      expect(world.backend.requests).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe("a chat's question", () => {
  it("can still be answered through orca_run_write at the message tier", async () => {
    const world = buildWorld();

    const result = await runWrite(
      world,
      { tier: "message", mode: "http" },
      { operation: QUESTION_METHOD, params: QUESTION_PARAMS },
    );

    expect(result.structuredContent).toMatchObject({
      operation: QUESTION_METHOD,
      operationClass: "message",
    });
    expect(decisionsIn(world.events)).toEqual(["orca_run_write allowed"]);
    expect(world.backend.requests).toHaveLength(1);
  });
});
