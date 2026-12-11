import { describe, expect, it } from "vitest";
import { TIERS, TRANSPORT_MODES } from "../../policy/tier.js";
import {
  loadRecordedResult,
  RECORDED_EPOCH_MS,
} from "../../test-support/agents/recorded-answers.js";
import {
  type AgentRows,
  backendByOperation,
  CHAT_REFERENCE,
  CHAT_SESSION_ID,
  chatAgent,
  FakeTime,
  inventoryAnswers,
  inventoryData,
  realGateAt,
  TERMINAL_REFERENCE,
  terminalAgent,
} from "../../test-support/gate/agent-fakes.js";
import {
  answerByOperation,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  type GateAnswer,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { callToolOnce, connectToolClient, errorOf } from "../../test-support/gate/tool-client.js";
import { Deadline, type PollTiming } from "../_shared/deadline.js";
import {
  createAgentWaitTool,
  MAX_WAIT_SECONDS,
  ORCA_AGENT_WAIT_TOOL,
  ORCA_AGENT_WAIT_TOOL_NAME,
} from "./orca-agent-wait.js";

const TARGETS = new FakeTargetRegistry([pairedTarget("alpha")]);
const REQUEST_ID = "00000000-0000-4000-8000-0000000000c1";
const DONE = loadRecordedResult("agent-wait-done") as Record<string, unknown>;

/** Calls the tool with a fake clock. */
function wait(gate: FakePolicyGate, args: Record<string, unknown>, time = new FakeTime()) {
  return callToolOnce(
    { tools: [createAgentWaitTool(time.timing)], gate, targets: TARGETS },
    ORCA_AGENT_WAIT_TOOL_NAME,
    { target: "alpha", ...args },
  );
}

/** A gate over a chat whose `agent wait` gives the answer. */
function chatGate(answer: GateAnswer): FakePolicyGate {
  return new FakePolicyGate(
    answerByOperation({ ...inventoryAnswers([chatAgent()]), "agent wait": answer }),
  );
}

/** A chat wait's answer from the recorded one, changed. */
function verdict(change: Record<string, unknown>): Record<string, unknown> {
  return { ...DONE, orcaSessionId: CHAT_SESSION_ID, requestId: REQUEST_ID, ...change };
}

/** A gate whose inventory shows each look in turn, then the last one for good. */
function changingGate(
  looks: readonly AgentRows[],
  onRead: () => void = () => undefined,
): FakePolicyGate {
  let reads = 0;
  const lookAt = (): AgentRows =>
    looks[Math.min(Math.floor(reads / 2), looks.length - 1)] ?? terminalAgent();
  const answerFor =
    (command: "agent list" | "worktree ps"): GateAnswer =>
    (call) => {
      const answer = inventoryAnswers([lookAt()])[command];
      reads += 1;
      onRead();
      return answer?.(call) ?? failed("internal");
    };
  return new FakePolicyGate(
    answerByOperation({
      "agent list": answerFor("agent list"),
      "worktree ps": answerFor("worktree ps"),
    }),
  );
}

describe("orca_agent_wait on a chat", () => {
  it("waits with agent wait for what is left of the deadline and passes Orca's verdict through", async () => {
    const gate = chatGate((call) => succeeded(call, verdict({})));

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(result.structuredContent).toEqual({
      target: "alpha",
      agent: CHAT_REFERENCE,
      kind: "chat",
      requestId: REQUEST_ID,
      status: "done",
      outcome: "success",
      turn: "own",
    });
    const call = gate.calls.find((each) => each.operation.name === "agent wait");
    expect(call?.args).toMatchObject({ flags: { "request-id": REQUEST_ID, timeout: "15" } });
    expect(call?.options?.timeoutMs).toBe(30_000);
  });

  it.each([
    ["a failed turn", { outcome: "failure" }, { status: "done", outcome: "failure" }],
    [
      "an outcome word it does not know",
      { outcome: "abandoned", turn: undefined },
      { status: "done" },
    ],
    [
      "a turn blocked on a question",
      { status: "timed_out", stage: "turn_running", blockedOn: "question" },
      { status: "blocked", blockedOn: "question", stage: "turn_running" },
    ],
    [
      "a turn blocked on a permission",
      { status: "timed_out", blockedOn: "permission" },
      { status: "blocked", blockedOn: "permission" },
    ],
    [
      "a time-out",
      { status: "timed_out", stage: "queued" },
      { status: "timed_out", stage: "queued" },
    ],
    [
      "a time-out blocked on something unknown",
      { status: "timed_out", blockedOn: "sign_in" },
      { status: "timed_out" },
    ],
    [
      "an unproven outcome",
      { status: "unproven", reason: "interrupted" },
      { status: "unproven", reason: "interrupted" },
    ],
    [
      "a fenced wait",
      { status: "fenced", reason: "context_replaced" },
      { status: "fenced", reason: "context_replaced" },
    ],
    [
      "a refused wait without a reason",
      { status: "refused" },
      { status: "refused", reason: "unknown" },
    ],
  ])("reports %s", async (_name, change, expected) => {
    const answer = verdict({ outcome: undefined, turn: undefined, ...change });
    const gate = chatGate((call) => succeeded(call, answer));

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(result.structuredContent).toMatchObject(expected);
  });

  it("accepts a verdict that no longer names the chat", async () => {
    const gate = chatGate((call) => succeeded(call, verdict({ orcaSessionId: null })));

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(result.structuredContent?.status).toBe("done");
  });

  it("refuses a request id that belongs to another chat", async () => {
    const gate = chatGate((call) =>
      succeeded(call, verdict({ orcaSessionId: "00000000-0000-4000-8000-0000000000ff" })),
    );

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("reports a verdict it does not know as an answer it cannot read", async () => {
    const gate = chatGate((call) => succeeded(call, verdict({ status: "sleeping" })));

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(errorOf(result)).toMatchObject({ code: "unexpected_answer" });
  });

  it.each([
    ["no request id", {}],
    ["an after", { requestId: REQUEST_ID, after: "2026-01-01T00:00:00Z" }],
  ])("refuses %s for a chat without waiting", async (_name, args) => {
    const gate = chatGate(() => failed("internal"));

    const result = await wait(gate, { agent: CHAT_REFERENCE, ...args });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(gate.calls.map((call) => call.operation.name)).not.toContain("agent wait");
  });

  it("waits at least one second when the resolution took the whole deadline", async () => {
    const time = new FakeTime();
    const inventory = inventoryAnswers([chatAgent()]);
    const gate = new FakePolicyGate(
      answerByOperation({
        ...inventory,
        "agent list": (call) => {
          time.now += 20_000;
          return inventory["agent list"]?.(call) ?? failed("internal");
        },
        "agent wait": (call) => succeeded(call, verdict({})),
      }),
    );

    await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID }, time);

    const call = gate.calls.find((each) => each.operation.name === "agent wait");
    expect(call?.args).toMatchObject({ flags: { timeout: "1" } });
  });

  it("reports a failed wait", async () => {
    const gate = chatGate(() => failed("target_unreachable"));

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(errorOf(result)).toMatchObject({ code: "target_unreachable" });
  });
});

describe("orca_agent_wait on a terminal agent", () => {
  it("returns at once when the agent's turn has ended, with Orca's outcome", async () => {
    const gate = changingGate([terminalAgent({ outcome: "success" })]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE });

    expect(result.structuredContent).toMatchObject({
      kind: "terminal",
      status: "done",
      outcome: "success",
      polls: 1,
      agentState: { reference: TERMINAL_REFERENCE, state: "done", lastTurnOutcome: "success" },
    });
  });

  it("does not report success when Orca gives no outcome", async () => {
    const gate = changingGate([terminalAgent()]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE });

    expect(result.structuredContent).toMatchObject({ status: "done" });
    expect(result.structuredContent?.outcome).toBeUndefined();
  });

  it("polls at the interval until the turn that started after `after` ends", async () => {
    const time = new FakeTime();
    const before = terminalAgent({ stateStartedAt: RECORDED_EPOCH_MS });
    const working = terminalAgent({ orcaState: "working", stateStartedAt: RECORDED_EPOCH_MS + 10 });
    const done = terminalAgent({ outcome: "failure", stateStartedAt: RECORDED_EPOCH_MS + 20 });
    const gate = changingGate([before, working, done]);
    const after = new Date(RECORDED_EPOCH_MS + 5).toISOString();

    const result = await wait(gate, { agent: TERMINAL_REFERENCE, after }, time);

    expect(result.structuredContent).toMatchObject({
      status: "done",
      outcome: "failure",
      polls: 3,
      after,
    });
    expect(time.sleeps).toEqual([2000, 2000]);
  });

  it("times out after floor(wait / interval) + 1 polls, carrying what to pass again", async () => {
    const time = new FakeTime();
    const gate = changingGate([terminalAgent({ orcaState: "working" })]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE, timeoutSeconds: 15 }, time);

    expect(result.structuredContent).toMatchObject({
      status: "timed_out",
      polls: 8,
      agent: TERMINAL_REFERENCE,
    });
    expect(gate.calls).toHaveLength(16);
    expect(time.sleeps).toHaveLength(7);
  });

  it("stops polling once the deadline passes, however few polls it made", async () => {
    const time = new FakeTime();
    const gate = changingGate([terminalAgent({ orcaState: "working" })], () => {
      time.now += 2500;
    });

    const result = await wait(gate, { agent: TERMINAL_REFERENCE, timeoutSeconds: 15 }, time);

    expect(result.structuredContent).toMatchObject({ status: "timed_out", polls: 3 });
  });

  it.each([
    [
      "a question",
      { orcaState: "waiting", programKind: "question" },
      { status: "blocked", blockedOn: "question" },
    ],
    [
      "a permission",
      { orcaState: "waiting", programKind: "permission" },
      { status: "blocked", blockedOn: "permission" },
    ],
    ["something Orca does not name", { orcaState: "waiting" }, { status: "blocked" }],
  ])("reports an agent blocked on %s, even from before `after`", async (_name, look, expected) => {
    const gate = changingGate([terminalAgent(look)]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE, after: "2999-01-01T00:00:00Z" });

    expect(result.structuredContent).toMatchObject(expected);
  });

  it("judges a turn by when the agent was last updated when Orca gives no state start", async () => {
    const agent = terminalAgent({ outcome: "success" });
    const gate = changingGate([{ ...agent, ps: { ...agent.ps, stateStartedAt: undefined } }]);
    const after = new Date(RECORDED_EPOCH_MS - 1).toISOString();

    const result = await wait(gate, { agent: TERMINAL_REFERENCE, after });

    expect(result.structuredContent).toMatchObject({ status: "done", polls: 1 });
  });

  it("follows the agent by its terminal when Orca names it mid-wait", async () => {
    const gate = changingGate([
      terminalAgent({ named: false, orcaState: "working" }),
      terminalAgent(),
    ]);

    const result = await wait(gate, { agent: `t.${"term_00000000-0000-4000-8000-000000000008"}` });

    expect(result.structuredContent).toMatchObject({
      status: "done",
      agentState: { reference: TERMINAL_REFERENCE },
    });
  });

  it("reports an agent that is gone mid-wait", async () => {
    const gate = changingGate([
      terminalAgent({ orcaState: "working" }),
      terminalAgent({ live: false }),
    ]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE });

    expect(errorOf(result)).toMatchObject({ code: "agent_not_found" });
  });

  it("reports a poll that fails", async () => {
    let reads = 0;
    const inventory = inventoryAnswers([terminalAgent({ orcaState: "working" })]);
    const gate = new FakePolicyGate((call) => {
      reads += 1;
      return reads > 2
        ? failed("timeout")
        : (inventory[call.operation.name]?.(call) ?? failed("internal"));
    });

    const result = await wait(gate, { agent: TERMINAL_REFERENCE });

    expect(errorOf(result)).toMatchObject({ code: "timeout" });
  });

  it.each([["a request id", { requestId: REQUEST_ID }, "invalid_arguments"]])(
    "refuses %s for a terminal agent",
    async (_name, args, code) => {
      const gate = changingGate([terminalAgent()]);

      const result = await wait(gate, { agent: TERMINAL_REFERENCE, ...args });

      expect(errorOf(result)).toMatchObject({ code });
    },
  );

  it("refuses a terminal agent that is not live", async () => {
    const gate = changingGate([terminalAgent({ live: false })]);

    const result = await wait(gate, { agent: TERMINAL_REFERENCE });

    expect(errorOf(result)).toMatchObject({ code: "agent_not_live" });
  });
});

describe("orca_agent_wait, cancelled", () => {
  it("stops polling when the client cancels the call", async () => {
    const controller = new AbortController();
    const gate = changingGate([terminalAgent({ orcaState: "working" })]);
    let pausedOnce: () => void = () => undefined;
    const paused = new Promise<void>((resolve) => {
      pausedOnce = resolve;
    });
    const timing: PollTiming = {
      startDeadline: (durationMs) => new Deadline(durationMs),
      sleep: async (_milliseconds, signal) => {
        controller.abort();
        await new Promise<void>((resolve) =>
          signal?.addEventListener("abort", () => resolve(), { once: true }),
        );
        pausedOnce();
      },
    };
    const connected = await connectToolClient({
      tools: [createAgentWaitTool(timing)],
      gate,
      targets: TARGETS,
    });

    const call = connected.client.callTool(
      {
        name: ORCA_AGENT_WAIT_TOOL_NAME,
        arguments: { target: "alpha", agent: TERMINAL_REFERENCE },
      },
      { signal: controller.signal },
    );
    await expect(call).rejects.toThrow();
    await paused;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await connected.close();

    expect(gate.calls).toHaveLength(2);
  });
});

describe("orca_agent_wait, refused", () => {
  it("refuses a wait longer than the maximum before any call", async () => {
    const gate = changingGate([terminalAgent()]);

    const result = await wait(gate, {
      agent: TERMINAL_REFERENCE,
      timeoutSeconds: MAX_WAIT_SECONDS + 1,
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(gate.calls).toEqual([]);
  });

  it("refuses an agent of a kind it does not know", async () => {
    const agent = chatAgent();
    const gate = new FakePolicyGate(
      answerByOperation(inventoryAnswers([{ list: { ...agent.list, kind: "browser" } }])),
    );

    const result = await wait(gate, { agent: CHAT_REFERENCE, requestId: REQUEST_ID });

    expect(errorOf(result)).toMatchObject({ code: "not_supported" });
  });
});

describe("orca_agent_wait through the real policy gate", () => {
  const cases = TIERS.flatMap((tier) => TRANSPORT_MODES.map((mode) => [tier, mode] as const));

  it.each(cases)("at %s over %s reads a terminal agent's state", async (tier, mode) => {
    const backend = backendByOperation(inventoryData([terminalAgent({ outcome: "success" })]));

    const result = await callToolOnce(
      {
        tools: [ORCA_AGENT_WAIT_TOOL],
        gate: realGateAt(tier, backend),
        targets: TARGETS,
        tier,
        mode,
      },
      ORCA_AGENT_WAIT_TOOL_NAME,
      { target: "alpha", agent: TERMINAL_REFERENCE, timeoutSeconds: 1 },
    );

    expect(result.structuredContent).toMatchObject({ status: "done", outcome: "success" });
  });

  it.each(cases)("at %s over %s waits, because waiting only reads", async (tier, mode) => {
    const backend = backendByOperation({
      ...inventoryData([chatAgent()]),
      "agent wait": verdict({}),
    });

    const result = await callToolOnce(
      {
        tools: [ORCA_AGENT_WAIT_TOOL],
        gate: realGateAt(tier, backend),
        targets: TARGETS,
        tier,
        mode,
      },
      ORCA_AGENT_WAIT_TOOL_NAME,
      { target: "alpha", agent: CHAT_REFERENCE, requestId: REQUEST_ID, timeoutSeconds: 1 },
    );

    expect(result.structuredContent).toMatchObject({ status: "done" });
    expect(backend.requests.map((request) => request.operation.name)).toEqual([
      "agent list",
      "worktree ps",
      "agent wait",
    ]);
  });
});
