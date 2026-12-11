import { describe, expect, it } from "vitest";
import {
  agentListAnswer,
  recordedAgentRows,
  recordedPsAgentRow,
  recordedUuid,
  worktreePsAnswer,
} from "../../../test-support/agents/recorded-answers.js";
import {
  answerByOperation,
  FakePolicyGate,
  failed,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../../test-support/gate/gate-fakes.js";
import type { PolicyGate } from "../../gate.js";
import type { GatedCaller } from "../gated-call.js";
import {
  AgentNotFoundError,
  InvalidAgentReferenceError,
  resolveAgent,
} from "./agent-resolution.js";

const ALPHA = pairedTarget("alpha");
const [TERMINAL_ROW = {}] = recordedAgentRows("agent-list-terminal") as Array<
  Record<string, unknown>
>;
const SESSION_ID = String(TERMINAL_ROW.orcaSessionId);
const HANDLE = `term_${recordedUuid(8)}`;

/** A caller for the given gate. */
function callerFor(gate: PolicyGate): GatedCaller {
  return { gate, auth: stdioAuth("observe"), mode: "stdio", tool: "test_tool" };
}

/** A gate whose inventory holds the given rows. */
function inventoryGate(
  agents: Record<string, unknown>[],
  psAgents: Record<string, unknown>[],
): FakePolicyGate {
  return new FakePolicyGate(
    answerByOperation({
      "agent list": (call) => succeeded(call, agentListAnswer(agents)),
      "worktree ps": (call) => succeeded(call, worktreePsAnswer(psAgents)),
    }),
  );
}

/** The recorded ps row for a pane, with its session. */
function psRow(paneKey: unknown, orcaSessionId: unknown, change: Record<string, unknown> = {}) {
  return { ...recordedPsAgentRow(), paneKey, orcaSessionId, ...change };
}

describe("resolveAgent", () => {
  it("resolves a terminal agent by session, with its session id and live handle", async () => {
    const gate = inventoryGate([TERMINAL_ROW], [psRow(TERMINAL_ROW.paneKey, SESSION_ID)]);

    const outcome = await resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `s.${SESSION_ID}`,
    });

    expect(outcome).toMatchObject({
      status: "succeeded",
      target: "alpha",
      answer: {
        agent: { kind: "terminal", hostsLiveAgent: true },
        selectors: { orcaSessionId: SESSION_ID, terminalHandle: HANDLE },
      },
    });
  });

  it("resolves an unnamed terminal agent by its handle, with no session id", async () => {
    const row = { ...TERMINAL_ROW, orcaSessionId: null };
    const gate = inventoryGate([row], [psRow(TERMINAL_ROW.paneKey, null)]);

    const outcome = await resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `t.${HANDLE}`,
    });

    expect(outcome.status === "succeeded" && outcome.answer.selectors).toEqual({
      terminalHandle: HANDLE,
    });
  });

  it("no longer resolves a terminal reference once Orca has named the agent", async () => {
    const gate = inventoryGate([TERMINAL_ROW], [psRow(TERMINAL_ROW.paneKey, SESSION_ID)]);

    const resolving = resolveAgent(callerFor(gate), { target: ALPHA, reference: `t.${HANDLE}` });

    await expect(resolving).rejects.toBeInstanceOf(AgentNotFoundError);
  });

  it("prefers the row hosting a live agent when a conversation is listed twice", async () => {
    const stale = { ...TERMINAL_ROW, paneKey: "old-tab:leaf", workspace: "stale" };
    const gate = inventoryGate([stale, TERMINAL_ROW], [psRow(TERMINAL_ROW.paneKey, SESSION_ID)]);

    const outcome = await resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `s.${SESSION_ID}`,
    });

    expect(outcome.status === "succeeded" && outcome.answer.agent.workspace).not.toBe("stale");
  });

  it("takes the first row when no copy of a conversation hosts a live agent", async () => {
    const first = { ...TERMINAL_ROW, workspace: "first" };
    const second = { ...TERMINAL_ROW, paneKey: "other-tab:leaf", workspace: "second" };
    const gate = inventoryGate([first, second], []);

    const outcome = await resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `s.${SESSION_ID}`,
    });

    expect(outcome.status === "succeeded" && outcome.answer.agent.workspace).toBe("first");
  });

  it("refuses a malformed reference before any call", async () => {
    const gate = inventoryGate([TERMINAL_ROW], []);

    const resolving = resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `orca_session_id:${SESSION_ID}`,
    });

    await expect(resolving).rejects.toBeInstanceOf(InvalidAgentReferenceError);
    expect(gate.calls).toEqual([]);
  });

  it("says only that no agent on the target has the reference", async () => {
    const gate = inventoryGate([TERMINAL_ROW], []);
    const reference = `s.${recordedUuid(99)}`;

    const error = await resolveAgent(callerFor(gate), { target: ALPHA, reference }).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(AgentNotFoundError);
    expect(error).toMatchObject({ code: "agent_not_found", target: "alpha" });
    const message = (error as Error).message;
    expect(message).not.toContain(recordedUuid(99));
    expect(message).not.toContain(SESSION_ID);
    expect(message).not.toContain(String(TERMINAL_ROW.workspace));
  });

  it("returns the inventory's refusal", async () => {
    const gate = new FakePolicyGate(
      answerByOperation({
        "agent list": () => failed("target_unreachable"),
        "worktree ps": () => failed("target_unreachable"),
      }),
    );

    const outcome = await resolveAgent(callerFor(gate), {
      target: ALPHA,
      reference: `s.${SESSION_ID}`,
    });

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "target_unreachable" } });
  });

  it("reports the error codes tools map", () => {
    expect(new InvalidAgentReferenceError().code).toBe("invalid_arguments");
  });
});
