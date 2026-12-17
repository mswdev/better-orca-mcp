import { afterEach, describe, expect, it } from "vitest";
import {
  ANSWER_MEMORY_FULL_MESSAGE,
  REPLY_TOO_LARGE_CODE,
} from "../../backend/_shared/answer-limits.js";
import { fanOutBoundMs } from "../../fleet/fan-out.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { PolicyCall, PolicyExecution, PolicyGate } from "../../policy/gate.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import {
  RECORDED_EPOCH_MS,
  recordedAgentRows,
} from "../../test-support/agents/recorded-answers.js";
import { agentGate, RECORDED_TERMINAL_ROW } from "../../test-support/gate/agent-gate.js";
import {
  denied,
  FakeTargetRegistry,
  failed,
  pairedTarget,
} from "../../test-support/gate/gate-fakes.js";
import {
  connectToolClient,
  errorOf,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import {
  lastLineOf,
  MAX_LAST_LINE_LENGTH,
  MAX_WAITING_LISTED_PER_MACHINE,
} from "./fleet-machines.js";
import {
  fitFleetStatus,
  ORCA_FLEET_STATUS_TOOL,
  ORCA_FLEET_STATUS_TOOL_NAME,
  SEE_MORE_MACHINES,
  SEE_MORE_WAITING,
} from "./orca-fleet-status.js";

const THREE = new FakeTargetRegistry([
  pairedTarget("alpha"),
  pairedTarget("beta"),
  pairedTarget("gamma"),
]);
const CHATS = recordedAgentRows("agent-list-chat-failed");
/** The shortest per-target timeout the configuration allows, in milliseconds. */
const SHORTEST_TARGET_TIMEOUT = "1000";
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Calls orca_fleet_status at observe. */
async function callStatus(
  gate: PolicyGate,
  args: Record<string, unknown> = {},
  setup: { targets?: TargetRegistry; variables?: Record<string, string> } = {},
) {
  const connection = await connectToolClient({
    tools: [ORCA_FLEET_STATUS_TOOL],
    gate,
    targets: setup.targets ?? THREE,
    variables: setup.variables ?? {},
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({ name: ORCA_FLEET_STATUS_TOOL_NAME, arguments: args });
}

/** The structured output of a result. */
function outputOf(result: { structuredContent?: unknown }) {
  return result.structuredContent as {
    machines: Record<string, unknown>[];
    cut: boolean;
    machinesNotShown?: number;
    seeMore?: string[];
  };
}

/** `count` waiting chats, each with its own id and a long message. */
function waitingChats(count: number): Record<string, unknown>[] {
  const waiting = CHATS.find((row) => row.state === "waiting") as Record<string, unknown>;
  return Array.from({ length: count }, (_unused, index) => ({
    ...waiting,
    orcaSessionId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    updatedAt: RECORDED_EPOCH_MS + index,
    lastAssistantMessage: `first line\n${"y".repeat(MAX_LAST_LINE_LENGTH * 2)}`,
  }));
}

describe("orca_fleet_status", () => {
  it("shows each machine's health, counts by state, and the agents waiting with what for", async () => {
    const gate = agentGate({ alpha: { agents: CHATS } });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result)).toEqual({
      cut: false,
      machines: [
        {
          target: "alpha",
          reachable: true,
          authenticated: true,
          agentCounts: { working: 0, waiting_for_user: 2, done: 3, unknown: 0 },
          listingComplete: true,
          waitingOnUser: [
            expect.objectContaining({ kind: "chat", agentType: "claude", blockedOn: "permission" }),
            expect.objectContaining({ kind: "chat", agentType: "claude", blockedOn: "question" }),
          ],
        },
      ],
    });
  });

  it("lists a waiting terminal agent with no reference, no reason and no title as it is", async () => {
    const waiting = {
      ...RECORDED_TERMINAL_ROW,
      orcaSessionId: null,
      state: "waiting",
      title: null,
    };
    const gate = agentGate({ alpha: { agents: [waiting], psAgents: [] } });

    const result = await callStatus(gate, { target: "alpha" });

    const [machine] = outputOf(result).machines as { waitingOnUser: Record<string, unknown>[] }[];
    expect(machine?.waitingOnUser).toEqual([
      {
        kind: "terminal",
        agentType: "claude",
        untrusted: { workspace: "listed-00000001", title: null, lastLine: null },
      },
    ]);
  });

  it.each(ONE_LINE_BREAKS)(
    "keeps a waiting agent's text on one line: %s in its names is U+FFFD",
    async (_name, lineBreak) => {
      const waiting = {
        ...RECORDED_TERMINAL_ROW,
        orcaSessionId: null,
        state: "waiting",
        workspace: `feature${lineBreak}work`,
        title: `Fix${lineBreak}login`,
        lastAssistantMessage: `Asked a question.${lineBreak}Which one?`,
      };
      const gate = agentGate({ alpha: { agents: [waiting], psAgents: [] } });

      const result = await callStatus(gate, { target: "alpha" });

      const [machine] = outputOf(result).machines as {
        waitingOnUser: Record<string, unknown>[];
      }[];
      expect(machine?.waitingOnUser[0]?.untrusted).toEqual({
        workspace: "feature\uFFFDwork",
        title: "Fix\uFFFDlogin",
        lastLine: "Which one?",
      });
    },
  );

  it("makes exactly two calls per machine, however many agents each has", async () => {
    const gate = agentGate({
      alpha: { agents: waitingChats(40) },
      beta: { agents: CHATS },
      gamma: { agents: [] },
    });

    await callStatus(gate);

    const perTarget = new Map<string, PolicyCall[]>();
    for (const call of gate.calls) {
      perTarget.set(call.target.name, [...(perTarget.get(call.target.name) ?? []), call]);
    }
    expect(
      [...perTarget].map(([name, calls]) => [name, calls.map((call) => call.operation.name)]),
    ).toEqual([
      ["alpha", ["agent list", "worktree ps"]],
      ["beta", ["agent list", "worktree ps"]],
      ["gamma", ["agent list", "worktree ps"]],
    ]);
  });

  it("shows an unreachable machine with its error, and still shows the others", async () => {
    const gate = agentGate({
      beta: { overrides: { "agent list": () => failed("target_unreachable") } },
      gamma: { overrides: { "agent list": () => failed("target_unauthenticated") } },
    });

    const result = await callStatus(gate);

    const machines = outputOf(result).machines;
    expect(machines[0]).toMatchObject({ target: "alpha", reachable: true });
    expect(machines[1]).toEqual({
      target: "beta",
      reachable: false,
      authenticated: false,
      error: {
        code: "target_unreachable",
        message:
          "The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
        retryable: true,
      },
    });
    expect(machines[2]).toMatchObject({ target: "gamma", reachable: true, authenticated: false });
  });

  it("shows a machine whose answers this server dropped unread as reachable and authenticated, with the error", async () => {
    const dropped = () =>
      failed("internal", { message: ANSWER_MEMORY_FULL_MESSAGE, orcaCode: REPLY_TOO_LARGE_CODE });
    const gate = agentGate({
      alpha: { overrides: { "agent list": dropped, "worktree ps": dropped } },
    });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result).machines).toEqual([
      {
        target: "alpha",
        reachable: true,
        authenticated: true,
        error: {
          code: "internal",
          message: ANSWER_MEMORY_FULL_MESSAGE,
          orcaCode: REPLY_TOO_LARGE_CODE,
          retryable: false,
        },
      },
    ]);
  });

  it("shows a machine that failed as internal with no Orca code as unreachable, as before", async () => {
    const gate = agentGate({
      alpha: {
        overrides: {
          "agent list": () => failed("internal"),
          "worktree ps": () => failed("internal"),
        },
      },
    });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result).machines).toEqual([
      {
        target: "alpha",
        reachable: false,
        authenticated: false,
        error: expect.objectContaining({ code: "internal" }),
      },
    ]);
  });

  it("shows a machine whose listing never started, but that answered the details call, as reachable", async () => {
    const gate = agentGate({
      alpha: { overrides: { "agent list": () => failed("timeout", { serverNeverStarted: true }) } },
    });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result).machines).toEqual([
      {
        target: "alpha",
        reachable: true,
        authenticated: true,
        error: expect.objectContaining({ code: "timeout" }),
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted|targetAnswered/);
  });

  it("shows a machine this server never asked with its error only, never as unreachable", async () => {
    const neverStarted = () => failed("timeout", { serverNeverStarted: true });
    const gate = agentGate({
      alpha: { overrides: { "agent list": neverStarted, "worktree ps": neverStarted } },
    });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result).machines).toEqual([
      { target: "alpha", error: expect.objectContaining({ code: "timeout" }) },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted/);
  });

  it("reads no more machines at once than the server's Orca CLI processes can start for two calls each", async () => {
    const inFlight = new Set<string>();
    let peak = 0;
    const slowList = async (call: PolicyCall) => {
      inFlight.add(call.target.name);
      peak = Math.max(peak, inFlight.size);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight.delete(call.target.name);
      return failed("target_unreachable");
    };
    const slow = { overrides: { "agent list": slowList } };
    const gate = agentGate({ alpha: slow, beta: slow, gamma: slow });

    await callStatus(gate, {}, { variables: { ORCA_MCP_CLI_PROCESSES: "3" } });

    expect(peak).toBe(1);
  });

  it("states the bound fanOutBoundMs keeps: the target timeout plus the stop allowance per round", async () => {
    const connection = await connectToolClient({
      tools: [ORCA_FLEET_STATUS_TOOL],
      gate: agentGate(),
      targets: THREE,
      variables: {},
      tier: "observe",
    });
    opened.push(connection);
    const stopSeconds = fanOutBoundMs(1, { timeoutMs: 0 }) / 1_000;

    const { tools } = await connection.client.listTools();

    expect(tools[0]?.description).toContain(
      `ceil(machines / machines at once) × (ORCA_MCP_TARGET_TIMEOUT_MS + ${stopSeconds} s)`,
    );
  });

  it("shows a machine that answered and one that timed out last, the same whether shaped early or late", async () => {
    const neverAnswers = (call: PolicyCall) =>
      new Promise<PolicyExecution>((resolve) => {
        call.options.signal?.addEventListener("abort", () => resolve(failed("cancelled")));
      });
    const gate = agentGate({
      alpha: { agents: CHATS },
      beta: { overrides: { "agent list": neverAnswers, "worktree ps": neverAnswers } },
    });
    const twoMachines = new FakeTargetRegistry([pairedTarget("beta"), pairedTarget("alpha")]);

    const result = await callStatus(
      gate,
      {},
      { targets: twoMachines, variables: { ORCA_MCP_TARGET_TIMEOUT_MS: SHORTEST_TARGET_TIMEOUT } },
    );

    expect(outputOf(result)).toEqual({
      cut: false,
      machines: [
        {
          target: "beta",
          reachable: false,
          authenticated: false,
          error: {
            code: "timeout",
            message: `The target did not answer within ${SHORTEST_TARGET_TIMEOUT} ms.`,
            operation: "cli:agent list",
            retryable: true,
          },
        },
        {
          target: "alpha",
          reachable: true,
          authenticated: true,
          agentCounts: { working: 0, waiting_for_user: 2, done: 3, unknown: 0 },
          listingComplete: true,
          waitingOnUser: [
            {
              agent: "s.00000000-0000-4000-8000-000000000007",
              kind: "chat",
              agentType: "claude",
              blockedOn: "permission",
              untrusted: {
                workspace: "chat-permission-00000003",
                title: "please stub:permission",
                lastLine: null,
              },
            },
            {
              agent: "s.00000000-0000-4000-8000-000000000009",
              kind: "chat",
              agentType: "claude",
              blockedOn: "question",
              untrusted: {
                workspace: "chat-question-00000004",
                title: "please stub:question",
                lastLine: null,
              },
            },
          ],
        },
      ],
    });
  });

  it("shows a machine the policy refuses with the refusal only", async () => {
    const gate = agentGate({ alpha: { overrides: { "agent list": () => denied("tier", "No.") } } });

    const result = await callStatus(gate, { target: "alpha" });

    expect(outputOf(result).machines).toEqual([
      { target: "alpha", error: expect.objectContaining({ code: "policy_denied" }) },
    ]);
  });

  it("lists at most ten waiting agents per machine, newest first, each with one bounded last line", async () => {
    const gate = agentGate({ alpha: { agents: waitingChats(MAX_WAITING_LISTED_PER_MACHINE + 3) } });

    const result = await callStatus(
      gate,
      { target: "alpha" },
      { variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "1048576" } },
    );

    const [machine] = outputOf(result).machines as {
      waitingOnUser: { agent: string; untrusted: { lastLine: string } }[];
      waitingNotListed: number;
    }[];
    expect(machine?.waitingOnUser).toHaveLength(MAX_WAITING_LISTED_PER_MACHINE);
    expect(machine?.waitingOnUser[0]?.agent).toBe("s.00000000-0000-4000-8000-000000000012");
    expect(machine?.waitingOnUser[0]?.untrusted.lastLine).toHaveLength(MAX_LAST_LINE_LENGTH);
    expect(machine?.waitingNotListed).toBe(3);
    expect(outputOf(result)).toMatchObject({ cut: true, seeMore: [SEE_MORE_WAITING] });
  });

  it("keeps the result within the output limit, and says how to see the rest", async () => {
    const targets = new FakeTargetRegistry(
      Array.from({ length: 30 }, (_unused, index) => pairedTarget(`m${index}`)),
    );
    const gate = agentGate(
      Object.fromEntries(
        Array.from({ length: 30 }, (_unused, index) => [`m${index}`, { agents: waitingChats(10) }]),
      ),
    );

    const result = await callStatus(
      gate,
      {},
      { targets, variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: "4096" } },
    );

    const output = outputOf(result);
    expect(resultBytes(toolResult(output))).toBeLessThanOrEqual(4096);
    expect(output.cut).toBe(true);
    expect(output.machinesNotShown).toBeGreaterThan(0);
    expect(output.seeMore).toEqual([SEE_MORE_WAITING, SEE_MORE_MACHINES]);
  });

  it("answers unknown target for a name outside the allow-list", async () => {
    const result = await callStatus(agentGate(), { target: "nobody" });

    expect(errorOf(result)).toMatchObject({ code: "unknown_target" });
  });
});

describe("fitFleetStatus", () => {
  it("leaves a result within the limit as it is", () => {
    const machines = [{ target: "alpha", reachable: true }];

    expect(fitFleetStatus(machines, 4096)).toEqual({ machines, cut: false });
  });

  it("drops waiting agents from the machine listing the most before dropping machines", () => {
    const agent = {
      kind: "chat" as const,
      agentType: "claude",
      untrusted: { workspace: "w", title: "t", lastLine: "x".repeat(100) },
    };
    const machines = [
      { target: "alpha", waitingOnUser: [agent] },
      { target: "beta", waitingOnUser: [agent, agent, agent] },
    ];

    const fittedSize = resultBytes(
      toolResult({
        machines: [
          { target: "alpha", waitingOnUser: [agent] },
          { target: "beta", waitingOnUser: [agent], waitingNotListed: 2 },
        ],
        cut: true,
        seeMore: [SEE_MORE_WAITING],
      }),
    );

    const fitted = fitFleetStatus(machines, fittedSize);

    expect(fitted.machines.map((machine) => machine.waitingOnUser?.length)).toEqual([1, 1]);
    expect(fitted.machines[1]?.waitingNotListed).toBe(2);
    expect(fitted.machinesNotShown).toBeUndefined();
  });

  it("drops machines from the end when no waiting agent is left to drop", () => {
    const machines = Array.from({ length: 50 }, (_unused, index) => ({
      target: `machine-${index}`,
    }));

    const fitted = fitFleetStatus(machines, 1024);

    expect(fitted.machines.length + (fitted.machinesNotShown ?? 0)).toBe(50);
    expect(fitted.seeMore).toEqual([SEE_MORE_MACHINES]);
  });
});

describe("lastLineOf", () => {
  it.each([
    [null, null],
    ["", null],
    ["  \n \r\n", null],
    ["one\r\ntwo\n\n", "two"],
    ["one\u2028two", "two"],
    ["one\u2029two\u2028 ", "two"],
    ["only", "only"],
  ])("gives the last line with text of %j", (message, line) => {
    expect(lastLineOf(message)).toBe(line);
  });
});
