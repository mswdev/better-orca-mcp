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
import { findAgentInTerminal } from "./agent-in-terminal.js";

const ALPHA = pairedTarget("alpha");
const [TERMINAL_ROW = {}] = recordedAgentRows("agent-list-terminal") as Array<
  Record<string, unknown>
>;
const HANDLE = `term_${recordedUuid(8)}`;

/** A caller for the given gate. */
function callerFor(gate: PolicyGate): GatedCaller {
  return { gate, auth: stdioAuth("observe"), mode: "stdio", tool: "test_tool" };
}

/** A gate whose inventory holds the recorded terminal agent, its details changed. */
function inventoryGate(details: Record<string, unknown>): FakePolicyGate {
  const psRow = { ...recordedPsAgentRow(), paneKey: TERMINAL_ROW.paneKey, ...details };
  return new FakePolicyGate(
    answerByOperation({
      "agent list": (call) => succeeded(call, agentListAnswer([TERMINAL_ROW])),
      "worktree ps": (call) => succeeded(call, worktreePsAnswer([psRow])),
    }),
  );
}

describe("findAgentInTerminal", () => {
  it("finds the live agent in a terminal, with its reference and selectors", async () => {
    const gate = inventoryGate({ orcaSessionId: TERMINAL_ROW.orcaSessionId });

    const outcome = await findAgentInTerminal(callerFor(gate), {
      target: ALPHA,
      terminalHandle: HANDLE,
    });

    expect(outcome).toMatchObject({
      status: "succeeded",
      answer: {
        agent: { reference: `s.${TERMINAL_ROW.orcaSessionId}`, hostsLiveAgent: true },
        selectors: { terminalHandle: HANDLE },
      },
    });
  });

  it("finds nothing when the terminal's process is not connected", async () => {
    const gate = inventoryGate({ orcaSessionId: TERMINAL_ROW.orcaSessionId, hasLivePty: false });

    const outcome = await findAgentInTerminal(callerFor(gate), {
      target: ALPHA,
      terminalHandle: HANDLE,
    });

    expect(outcome).toMatchObject({ status: "succeeded", answer: undefined });
  });

  it("finds nothing in another terminal", async () => {
    const gate = inventoryGate({ orcaSessionId: TERMINAL_ROW.orcaSessionId });

    const outcome = await findAgentInTerminal(callerFor(gate), {
      target: ALPHA,
      terminalHandle: `term_${recordedUuid(99)}`,
    });

    expect(outcome).toMatchObject({ status: "succeeded", answer: undefined });
  });

  it("refuses a handle not in Orca's form before any call", async () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("no call expected");
    });

    const outcome = await findAgentInTerminal(callerFor(gate), {
      target: ALPHA,
      terminalHandle: "--all",
    });

    expect(outcome).toEqual({ status: "succeeded", target: "alpha", answer: undefined });
    expect(gate.calls).toEqual([]);
  });

  it("passes on a failed inventory", async () => {
    const gate = new FakePolicyGate(() => failed("target_unreachable"));

    const outcome = await findAgentInTerminal(callerFor(gate), {
      target: ALPHA,
      terminalHandle: HANDLE,
    });

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "target_unreachable" } });
  });
});
