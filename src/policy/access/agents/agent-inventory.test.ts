import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../../backend/_shared/answer-turns.js";
import { SurfaceBackendRouter } from "../../../backend/backend-router.js";
import { CliBackend } from "../../../backend/cli/routed/cli-backend.js";
import { getClassificationLookup } from "../../../catalog/classification-lookup.js";
import { loadEnv } from "../../../config/env.js";
import {
  agentListAnswer,
  loadRecordedResult,
  recordedAgentRows,
  recordedPsAgentRow,
  recordedUuid,
  worktreePsAnswer,
} from "../../../test-support/agents/recorded-answers.js";
import { EVERY_RUNTIME_SERVED, FakeCommandRunner } from "../../../test-support/cli-fakes.js";
import type { GateAnswer } from "../../../test-support/gate/gate-fakes.js";
import {
  answerByOperation,
  denied,
  FakePolicyGate,
  failed,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../../test-support/gate/gate-fakes.js";
import { createPolicyConfig } from "../../engine/policy-config.js";
import { AuditedPolicyGate } from "../../engine/policy-gate.js";
import type { PolicyCall, PolicyGate } from "../../gate.js";
import type { GatedCaller } from "../gated-call.js";
import { readAgentInventory } from "./agent-inventory.js";

const ALPHA = pairedTarget("alpha");
const TERMINAL_ROWS = recordedAgentRows("agent-list-terminal");
const [TERMINAL_ROW = {}] = TERMINAL_ROWS;
const HANDLE = `term_${recordedUuid(8)}`;

/** A caller for the given gate. */
function callerFor(gate: PolicyGate): GatedCaller {
  return { gate, auth: stdioAuth("observe"), mode: "stdio", tool: "test_tool" };
}

/** The recorded ps row, moved to the recorded terminal row's pane and session. */
function matchingPsRow(change: Record<string, unknown> = {}): Record<string, unknown> {
  const { paneKey, orcaSessionId } = TERMINAL_ROW;
  return { ...recordedPsAgentRow(), paneKey, orcaSessionId, ...change };
}

/** A gate answering `agent list` and `worktree ps` as given. */
function inventoryGate(listAnswer: GateAnswer, psAnswer: GateAnswer): FakePolicyGate {
  return new FakePolicyGate(
    answerByOperation({ "agent list": listAnswer, "worktree ps": psAnswer }),
  );
}

/** A gate answering both calls with recorded answers. */
function recordedGate(
  agents: Record<string, unknown>[] = TERMINAL_ROWS,
  psAgents: Record<string, unknown>[] = [matchingPsRow()],
): FakePolicyGate {
  return inventoryGate(
    (call) => succeeded(call, agentListAnswer(agents)),
    (call) => succeeded(call, worktreePsAnswer(psAgents)),
  );
}

describe("readAgentInventory", () => {
  it("makes one agent list and one worktree ps call, with only the read limit", async () => {
    const gate = recordedGate();

    await readAgentInventory(callerFor(gate), { target: ALPHA, timeoutMs: 900 });

    expect(gate.calls.map((call) => [call.operation.name, call.args, call.options])).toEqual([
      [
        "agent list",
        { kind: "cli", positionals: [], flags: {} },
        expect.objectContaining({ timeoutMs: 900 }),
      ],
      [
        "worktree ps",
        { kind: "cli", positionals: [], flags: { limit: "1000" } },
        expect.objectContaining({ timeoutMs: 900 }),
      ],
    ]);
  });

  it("joins a terminal agent to its details, with the listing complete", async () => {
    const outcome = await readAgentInventory(callerFor(recordedGate()), { target: ALPHA });

    expect(outcome.status).toBe("succeeded");
    if (outcome.status !== "succeeded") return;
    expect(outcome.answer.agents).toHaveLength(1);
    expect(outcome.answer.agents[0]).toMatchObject({
      reference: `s.${TERMINAL_ROW.orcaSessionId}`,
      kind: "terminal",
      hostsLiveAgent: true,
    });
    expect(outcome.answer).toMatchObject({
      isComplete: true,
      unreadableCount: 0,
      details: { read: true, isComplete: true },
    });
  });

  it("reads the recorded chats: a question waits, a permission blocks, a failed turn is done", async () => {
    const agents = recordedAgentRows("agent-list-chat-failed");

    const outcome = await readAgentInventory(callerFor(recordedGate(agents, [])), {
      target: ALPHA,
    });

    expect(
      outcome.status === "succeeded" &&
        outcome.answer.agents.map((agent) => [
          agent.title,
          agent.state,
          agent.blockedOn,
          agent.hostsLiveAgent,
        ]),
    ).toEqual([
      ["please stub:fail", "done", undefined, true],
      ["hello chat", "done", undefined, true],
      ["please stub:permission", "waiting_for_user", "permission", true],
      ["please stub:question", "waiting_for_user", "question", true],
      ["second chat message", "done", undefined, true],
    ]);
  });

  it("reads what a terminal agent waits for from its terminal status", async () => {
    const agents = [{ ...TERMINAL_ROW, state: "waiting" }];
    const psRow = matchingPsRow({ programStatus: { state: "blocked", kind: "question" } });

    const outcome = await readAgentInventory(callerFor(recordedGate(agents, [psRow])), {
      target: ALPHA,
    });

    expect(outcome.status === "succeeded" && outcome.answer.agents[0]).toMatchObject({
      state: "waiting_for_user",
      orcaState: "waiting",
      blockedOn: "question",
    });
  });

  it("ignores details of another agent that now runs in the same pane", async () => {
    const psRow = matchingPsRow({ orcaSessionId: recordedUuid(77) });

    const outcome = await readAgentInventory(callerFor(recordedGate(TERMINAL_ROWS, [psRow])), {
      target: ALPHA,
    });

    expect(outcome.status === "succeeded" && outcome.answer.agents[0]?.hostsLiveAgent).toBe(false);
  });

  it("keeps the first details of a repeated pane, and skips details it cannot read", async () => {
    const psRows = [{ address: HANDLE }, matchingPsRow(), matchingPsRow({ hasLivePty: false })];

    const outcome = await readAgentInventory(callerFor(recordedGate(TERMINAL_ROWS, psRows)), {
      target: ALPHA,
    });

    expect(outcome.status === "succeeded" && outcome.answer.agents[0]?.hostsLiveAgent).toBe(true);
  });

  it("counts rows it cannot read and lists the rest", async () => {
    const agents = [
      { ...TERMINAL_ROW, updatedAt: "yesterday" },
      ...recordedAgentRows("agent-list-chat"),
    ];

    const outcome = await readAgentInventory(callerFor(recordedGate(agents)), { target: ALPHA });

    expect(outcome.status === "succeeded" && outcome.answer).toMatchObject({
      unreadableCount: 1,
      agents: [{ kind: "chat" }],
    });
  });

  it("says the listing is incomplete when Orca cut it", async () => {
    const gate = inventoryGate(
      (call) => succeeded(call, { ...agentListAnswer(TERMINAL_ROWS), truncated: true }),
      (call) => succeeded(call, { ...worktreePsAnswer([]), truncated: true }),
    );

    const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

    expect(outcome.status === "succeeded" && outcome.answer).toMatchObject({
      isComplete: false,
      details: { read: true, isComplete: false },
    });
  });

  it("lists the agents without details when worktree ps fails, and says why", async () => {
    const gate = inventoryGate(
      (call) => succeeded(call, loadRecordedResult("agent-list-terminal")),
      () => failed("timeout"),
    );

    const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

    expect(outcome.status).toBe("succeeded");
    if (outcome.status !== "succeeded") return;
    expect(outcome.answer.agents[0]?.hostsLiveAgent).toBe(false);
    expect(outcome.answer.details).toMatchObject({
      read: false,
      refusal: { status: "failed", failure: { code: "timeout" } },
    });
  });

  it.each([
    ["denied", () => denied("tier", "Not at this tier.")],
    ["failed", () => failed("target_unreachable")],
  ])("returns the agent list refusal when it is %s", async (status, answer) => {
    const gate = inventoryGate(answer, (call) => succeeded(call, worktreePsAnswer([])));

    const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

    expect(outcome).toMatchObject({ status, target: "alpha" });
  });
});

describe("readAgentInventory through the real gate", () => {
  const env = loadEnv({ variables: {} });

  /** The real gate at the observe tier, over a CLI that replays the recorded answers in order. */
  function realGate(runner: FakeCommandRunner): AuditedPolicyGate {
    const backend = new CliBackend({
      runner,
      actsOnThisMachine: () => false,
      defaults: {
        timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
        outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
      },
      served: EVERY_RUNTIME_SERVED,
    });
    return new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config: createPolicyConfig({
        ORCA_MCP_TIER: "observe",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
      router: new SurfaceBackendRouter({ cli: backend }),
      audit: { record: async () => undefined },
    });
  }

  it.each([
    [
      "the details call never started either: the listing's refusal, nothing asked",
      () => failed("timeout", { serverNeverStarted: true }),
      { code: "timeout", serverNeverStarted: true, targetAnswered: undefined },
    ],
    [
      "the policy refused the details call: the listing's refusal, nothing asked",
      () => denied("tier"),
      { code: "timeout", serverNeverStarted: true, targetAnswered: undefined },
    ],
    [
      "the details call succeeded: the listing did not run, the target answered",
      (call: PolicyCall) => succeeded(call, worktreePsAnswer([])),
      { code: "timeout", serverNeverStarted: true, targetAnswered: true },
    ],
    [
      "the details call started and failed: its failure",
      () => failed("target_unreachable"),
      { code: "target_unreachable", serverNeverStarted: undefined, targetAnswered: undefined },
    ],
  ] as const)(
    "tells what is known of the target when the listing never started: %s",
    async (_label, psAnswer, expected) => {
      const gate = inventoryGate(() => failed("timeout", { serverNeverStarted: true }), psAnswer);

      const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

      expect(outcome.status).toBe("failed");
      const failure = outcome.status === "failed" ? outcome.failure : undefined;
      expect({
        code: failure?.code,
        serverNeverStarted: failure?.serverNeverStarted,
        targetAnswered: failure?.targetAnswered,
      }).toEqual(expected);
    },
  );

  it("keeps a listing that started and failed as it is, whatever the details call did", async () => {
    const gate = inventoryGate(
      () => failed("orca_error"),
      (call) => succeeded(call, worktreePsAnswer([])),
    );

    const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "orca_error" } });
    expect(outcome.status === "failed" && outcome.failure.targetAnswered).toBeUndefined();
  });

  it("keeps a refused listing as it is when the details call reached the target", async () => {
    const gate = inventoryGate(
      () => denied("tier"),
      (call) => succeeded(call, worktreePsAnswer([])),
    );

    const outcome = await readAgentInventory(callerFor(gate), { target: ALPHA });

    expect(outcome).toMatchObject({ status: "denied", reason: "tier" });
  });

  it("is allowed at the lowest tier: both commands are classed read", async () => {
    const runner = new FakeCommandRunner()
      .answer({ result: loadRecordedResult("agent-list-terminal") })
      .answer({ result: worktreePsAnswer([matchingPsRow()]) });

    const outcome = await readAgentInventory(callerFor(realGate(runner)), { target: ALPHA });

    expect(outcome.status === "succeeded" && outcome.answer.agents[0]?.hostsLiveAgent).toBe(true);
    expect(runner.invocations.map((invocation) => invocation.argv.slice(0, 2))).toEqual([
      ["agent", "list"],
      ["worktree", "ps"],
    ]);
  });
});
