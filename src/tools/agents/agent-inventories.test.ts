import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { PolicyExecution } from "../../policy/gate.js";
import { agentGate, RECORDED_TERMINAL_ROW } from "../../test-support/gate/agent-gate.js";
import { FakeTargetRegistry, failed, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { defineTool } from "../_shared/define-tool.js";
import { readInventories } from "./agent-inventories.js";

/** The shortest per-target timeout the configuration allows, so the slow target ends soon. */
const TARGET_TIMEOUT_MS = "1000";
const TEST_TOOL_NAME = "test_inventories";
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Whether an event is the end of a turn: its step ended, or its run let go of its slot. */
function isTurnEnd(event: string): boolean {
  return event === "step-end" || event === "release";
}

/** A call that never answers on its own: it ends only when its target's time is up. */
function answerWhenCancelled(signal: AbortSignal | undefined, onCancel: () => void) {
  return new Promise<PolicyExecution>((resolve) => {
    signal?.addEventListener("abort", () => {
      onCancel();
      resolve(failed("cancelled"));
    });
  });
}

/** A tool that reads every target's inventory, noting when each is shaped and when all settle. */
function recordingTool(events: string[]) {
  return defineTool({
    name: TEST_TOOL_NAME,
    title: "Inventories",
    description: "Reads every target's inventory.",
    input: z.strictObject({}),
    output: z.object({ statuses: z.array(z.string()) }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handle: async (call) => {
      const outcomes = await readInventories(call, undefined, (inventory, target) => {
        events.push(`shaped ${target}`);
        return inventory.agents.length;
      });
      events.push("settled");
      return { statuses: outcomes.map((outcome) => outcome.status) };
    },
  });
}

describe("readInventories", () => {
  it("shapes each target's inventory in that target's own task, inside its last answer turn, before a slower target times out", async () => {
    const events: string[] = [];
    const gate = agentGate({
      fast: { agents: [RECORDED_TERMINAL_ROW] },
      slow: {
        overrides: {
          "agent list": (call) =>
            answerWhenCancelled(call.options.signal, () => events.push("slow timed out")),
        },
      },
    });
    // Every step of reading an answer, so the test can see which turn the shaping ran in.
    gate.turns.watch((entry) => {
      const isStep = entry.kind === "grant" || entry.kind === "step";
      events.push(isStep ? `turn ${entry.step}` : entry.kind);
    });
    const connection = await connectToolClient({
      tools: [recordingTool(events)],
      gate,
      targets: new FakeTargetRegistry([pairedTarget("slow"), pairedTarget("fast")]),
      variables: { ORCA_MCP_TARGET_TIMEOUT_MS: TARGET_TIMEOUT_MS },
      tier: "observe",
    });
    opened.push(connection);

    const result = await connection.client.callTool({ name: TEST_TOOL_NAME, arguments: {} });

    const milestones = events.filter((event) => !event.startsWith("turn") && !isTurnEnd(event));
    expect(milestones).toEqual(["shaped fast", "slow timed out", "settled"]);
    expect(events[events.indexOf("shaped fast") - 1]).toBe("turn tool-output");
    expect(result.structuredContent).toEqual({ statuses: ["failed", "succeeded"] });
  });
});
