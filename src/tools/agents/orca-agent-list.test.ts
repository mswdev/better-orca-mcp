import { afterEach, describe, expect, it } from "vitest";
import type { CliArgs } from "../../backend/request.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { AgentRecord } from "../../policy/access/agents/agent-record.js";
import type { PolicyCall, PolicyGate } from "../../policy/gate.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import {
  RECORDED_EPOCH_MS,
  recordedAgentRows,
  recordedUuid,
} from "../../test-support/agents/recorded-answers.js";
import {
  agentGate,
  matchingPsRow,
  RECORDED_TERMINAL_ROW,
} from "../../test-support/gate/agent-gate.js";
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
import { MAX_LISTED_LAST_MESSAGE_LENGTH } from "./agent-items.js";
import {
  matchesFilters,
  ORCA_AGENT_LIST_TOOL,
  ORCA_AGENT_LIST_TOOL_NAME,
} from "./orca-agent-list.js";

const ALPHA_AND_BETA = new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]);
const CHATS = recordedAgentRows("agent-list-chat-failed");
const SESSION_ID = String(RECORDED_TERMINAL_ROW.orcaSessionId);
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Calls orca_agent_list at observe. */
async function callList(
  gate: PolicyGate,
  args: Record<string, unknown> = {},
  targets: TargetRegistry = ALPHA_AND_BETA,
) {
  const connection = await connectToolClient({
    tools: [ORCA_AGENT_LIST_TOOL],
    gate,
    targets,
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({ name: ORCA_AGENT_LIST_TOOL_NAME, arguments: args });
}

/** The CLI flags of a call. */
function flagsOf(call: PolicyCall): object {
  return (call.args as CliArgs).flags;
}

/** The structured output of a result. */
function outputOf(result: { structuredContent?: unknown }) {
  return result.structuredContent as {
    agents: Record<string, unknown>[];
    targets: Record<string, unknown>[];
    nextCursor?: string;
  };
}

describe("orca_agent_list", () => {
  it("lists every target's agents, typed, with agent-written text under untrusted", async () => {
    const result = await callList(agentGate());

    const output = outputOf(result);
    expect(output.agents.map((agent) => agent.target)).toEqual(["alpha", "beta"]);
    expect(output.agents[0]).toEqual({
      target: "alpha",
      agent: `s.${SESSION_ID}`,
      kind: "terminal",
      agentType: "claude",
      state: "done",
      orcaState: "done",
      hostsLiveAgent: true,
      hasConversation: true,
      updatedAt: RECORDED_EPOCH_MS,
      stateStartedAt: RECORDED_EPOCH_MS,
      untrusted: {
        worktreeId: RECORDED_TERMINAL_ROW.worktreeId,
        workspace: "listed-00000001",
        repository: "project",
        title: null,
        lastMessage: null,
      },
    });
    expect(output.targets).toEqual([
      { name: "alpha", listed: true, complete: true, livenessKnown: true, matchingCount: 1 },
      { name: "beta", listed: true, complete: true, livenessKnown: true, matchingCount: 1 },
    ]);
  });

  it("makes two calls per target, agent list and worktree ps, whatever the number of agents", async () => {
    const gate = agentGate({ alpha: { agents: CHATS }, beta: { agents: [...CHATS, ...CHATS] } });

    await callList(gate);

    expect(gate.calls.map((call) => [call.target.name, call.operation.name, call.args])).toEqual([
      ["alpha", "agent list", { kind: "cli", positionals: [], flags: {} }],
      ["alpha", "worktree ps", { kind: "cli", positionals: [], flags: { limit: "1000" } }],
      ["beta", "agent list", { kind: "cli", positionals: [], flags: {} }],
      ["beta", "worktree ps", { kind: "cli", positionals: [], flags: { limit: "1000" } }],
    ]);
  });

  it("filters on this side: waiting agents, with what they wait for", async () => {
    const gate = agentGate({ alpha: { agents: CHATS } });

    const result = await callList(gate, { target: "alpha", waitingOnUser: true });

    expect(outputOf(result).agents.map((agent) => [agent.orcaState, agent.blockedOn])).toEqual([
      ["blocked", "permission"],
      ["waiting", "question"],
    ]);
    expect(gate.calls.every((call) => Object.keys(flagsOf(call)).length <= 1)).toBe(true);
  });

  it("never puts client text into the command: a flag-like worktree filter matches nothing", async () => {
    const gate = agentGate();

    const result = await callList(gate, { worktreeId: "--environment=other" });

    expect(outputOf(result).agents).toEqual([]);
    expect(gate.calls.map(flagsOf)).toEqual([{}, { limit: "1000" }, {}, { limit: "1000" }]);
  });

  it("reports a target that cannot be listed and lists the others", async () => {
    const gate = agentGate({
      beta: { overrides: { "agent list": () => failed("target_unreachable") } },
    });

    const result = await callList(gate);

    expect(outputOf(result).agents).toHaveLength(1);
    expect(outputOf(result).targets[1]).toEqual({
      name: "beta",
      listed: false,
      error: {
        code: "target_unreachable",
        message:
          "The target's Orca could not be reached; if the connection was lost during the call, it may have taken effect.",
        retryable: true,
      },
    });
  });

  it("reports a target whose listing never started as not listed, with no word on whether it answered", async () => {
    const gate = agentGate({
      beta: {
        overrides: { "agent list": () => failed("timeout", { serverNeverStarted: true }) },
      },
    });

    const result = await callList(gate);

    expect(outputOf(result).targets[1]).toEqual({
      name: "beta",
      listed: false,
      error: expect.objectContaining({ code: "timeout" }),
    });
    expect(JSON.stringify(result)).not.toMatch(/serverNeverStarted|targetAnswered|reachable/);
  });

  it("fails the call when the one target named cannot be listed", async () => {
    const gate = agentGate({ alpha: { overrides: { "agent list": () => denied("tier", "No.") } } });

    const result = await callList(gate, { target: "alpha" });

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", target: "alpha" });
  });

  it("reports no agent as live, and says so, when worktree ps fails", async () => {
    const gate = agentGate({ alpha: { overrides: { "worktree ps": () => failed("timeout") } } });

    const result = await callList(gate, { target: "alpha" });

    expect(outputOf(result).agents[0]?.hostsLiveAgent).toBe(false);
    expect(outputOf(result).targets[0]).toMatchObject({ listed: true, livenessKnown: false });
  });

  it("counts rows it cannot read, and reports an unknown state word as unknown", async () => {
    const agents = [{ ...RECORDED_TERMINAL_ROW, state: "sleeping" }, { paneKey: "x" }];

    const result = await callList(agentGate({ alpha: { agents } }), { target: "alpha" });

    expect(outputOf(result).agents[0]).toMatchObject({ state: "unknown", orcaState: "sleeping" });
    expect(outputOf(result).targets[0]).toMatchObject({ unreadableCount: 1, matchingCount: 1 });
  });

  it("removes secrets from agent text, replaces control characters, and bounds it", async () => {
    const message = `see orca://pair?code=abc\u0007 ${"x".repeat(MAX_LISTED_LAST_MESSAGE_LENGTH)}`;
    const agents = [{ ...CHATS[0], lastAssistantMessage: message, title: "title\u001b[31m" }];

    const result = await callList(agentGate({ alpha: { agents } }), { target: "alpha" });

    const untrusted = outputOf(result).agents[0]?.untrusted as Record<string, string>;
    expect(untrusted.lastMessage).toMatch(/^see \[redacted\]/);
    expect(untrusted.lastMessage?.length).toBeLessThanOrEqual(MAX_LISTED_LAST_MESSAGE_LENGTH);
    expect(untrusted.title).not.toContain("\u001b");
  });

  it.each(ONE_LINE_BREAKS)(
    "keeps listed text on one line: %s in a name, a title or the last message is U+FFFD",
    async (_name, lineBreak) => {
      const agents = [
        {
          ...CHATS[0],
          workspace: `feature${lineBreak}work`,
          repo: `repo${lineBreak}name`,
          title: `Fix${lineBreak}login`,
          lastAssistantMessage: `Done.${lineBreak}Tests pass.`,
        },
      ];

      const result = await callList(agentGate({ alpha: { agents } }), { target: "alpha" });

      expect(outputOf(result).agents[0]?.untrusted).toMatchObject({
        workspace: "feature\uFFFDwork",
        repository: "repo\uFFFDname",
        title: "Fix\uFFFDlogin",
        lastMessage: "Done.\uFFFDTests pass.",
      });
    },
  );

  it("pages by agent across targets, and refuses the cursor for other filters", async () => {
    const gate = agentGate({ alpha: { agents: CHATS }, beta: { agents: CHATS } });

    const first = outputOf(await callList(gate, { limit: 3 }));
    const second = outputOf(await callList(gate, { limit: 3, cursor: first.nextCursor }));
    const foreign = await callList(gate, { limit: 3, kind: "chat", cursor: first.nextCursor });

    expect(first.agents).toHaveLength(3);
    expect(second.agents.map((agent) => agent.target)).toEqual(["alpha", "alpha", "beta"]);
    expect(errorOf(foreign)).toMatchObject({ code: "invalid_arguments" });
  });

  it("refuses an unknown argument and an unknown state", async () => {
    const extra = await callList(agentGate(), { environment: "other" });
    const state = await callList(agentGate(), { state: ["sleeping"] });

    expect(errorOf(extra)).toMatchObject({ code: "invalid_arguments" });
    expect(errorOf(state)).toMatchObject({ code: "invalid_arguments" });
  });
});

describe("orca_agent_list rows", () => {
  it("reports how a finished agent's last turn went, and a worktree id it cannot pass on not at all", async () => {
    const agents = [
      { ...RECORDED_TERMINAL_ROW, worktreeId: "repo::/path/\u0007bell", repo: undefined },
    ];
    const psAgents = [matchingPsRow({ mainAgent: { outcome: "failure" } })];

    const result = await callList(agentGate({ alpha: { agents, psAgents } }), { target: "alpha" });

    const [item] = outputOf(result).agents;
    expect(item).toMatchObject({ state: "done", lastTurnOutcome: "failure" });
    expect(item?.untrusted).toEqual({
      workspace: "listed-00000001",
      title: null,
      lastMessage: null,
    });
  });

  it("lists an agent that has neither a conversation nor a live terminal without a reference", async () => {
    const agents = [{ ...RECORDED_TERMINAL_ROW, orcaSessionId: null }];

    const result = await callList(agentGate({ alpha: { agents, psAgents: [] } }), {
      target: "alpha",
    });

    expect(outputOf(result).agents[0]).not.toHaveProperty("agent");
    expect(outputOf(result).agents[0]).toMatchObject({
      hostsLiveAgent: false,
      hasConversation: false,
    });
  });

  it("filters by state on this side", async () => {
    const gate = agentGate({ alpha: { agents: CHATS } });

    const result = await callList(gate, {
      target: "alpha",
      state: ["waiting_for_user", "done"],
      kind: "chat",
    });

    expect(outputOf(result).agents).toHaveLength(CHATS.length);
  });
});

describe("matchesFilters", () => {
  const record = {
    state: "waiting_for_user",
    kind: "chat",
    worktreeId: "repo::/path/to/wt",
  } as AgentRecord;

  it("matches when every filter given matches", () => {
    expect(matchesFilters(record, {})).toBe(true);
    expect(
      matchesFilters(record, {
        state: ["waiting_for_user", "working"],
        kind: "chat",
        waitingOnUser: true,
        worktreeId: "repo::/path/to/wt",
      }),
    ).toBe(true);
  });

  it.each([
    ["state", { state: ["done" as const] }],
    ["kind", { kind: "terminal" as const }],
    ["waitingOnUser", { waitingOnUser: false }],
    ["worktreeId", { worktreeId: "repo::/path/to/other" }],
  ])("does not match a different %s", (_label, filters) => {
    expect(matchesFilters(record, filters)).toBe(false);
  });
});

describe("orca_agent_list liveness", () => {
  it("reports a terminal agent whose terminal is not connected as not live", async () => {
    const psAgents = [matchingPsRow({ hasLivePty: undefined })];

    const result = await callList(agentGate({ alpha: { psAgents } }), { target: "alpha" });

    expect(outputOf(result).agents[0]).toMatchObject({ hostsLiveAgent: false });
  });

  it("gives an unnamed terminal agent in a live terminal a terminal reference", async () => {
    const agents = [{ ...RECORDED_TERMINAL_ROW, orcaSessionId: null }];
    const psAgents = [matchingPsRow({ orcaSessionId: null })];

    const result = await callList(agentGate({ alpha: { agents, psAgents } }), { target: "alpha" });

    expect(outputOf(result).agents[0]).toMatchObject({
      agent: `t.term_${recordedUuid(8)}`,
      hasConversation: false,
    });
  });
});
