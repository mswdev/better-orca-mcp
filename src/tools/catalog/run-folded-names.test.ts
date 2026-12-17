import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate, foldedNameMessage } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";
import { FakeBackend, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ReceivedToolResult,
} from "../../test-support/gate/tool-client.js";
import { ORCA_RUN_READ_TOOL } from "./orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "./orca-run-write.js";

/*
 * `orca_run_read` and `orca_run_write` with an operation name that folds a positional into a
 * command (`cli:search flaky`), beside the same call spelled canonically. The gate refuses the
 * folded spelling as `invalid_arguments`, so the caller's next step is to spell it properly.
 */

/** The operator denies `search` by its exact name. */
const DENY_SEARCH = ["cli:search"];

/** A run tool's call through the real gate over stdio, and what the backend and the audit saw. */
async function runTool(
  tool: "orca_run_read" | "orca_run_write",
  input: Record<string, unknown>,
  setting: { readonly tier: Tier; readonly deny?: string[] },
) {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(() => ({ ok: true }));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: setting.deny,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  const setup = {
    tools: [ORCA_RUN_READ_TOOL, ORCA_RUN_WRITE_TOOL],
    gate,
    targets: new FakeTargetRegistry([createLocalTarget()]),
    tier: setting.tier,
  };
  const result = await callToolOnce(setup, tool, { target: "local", ...input });
  return { result, backendCalls: backend.requests.length, events };
}

/** `ran`, or the refusal's code and reason. */
function outcomeOf(result: ReceivedToolResult): unknown {
  if (result.isError !== true) {
    return "ran";
  }
  const { code, reason } = errorOf(result);
  return reason === undefined ? code : [code, reason];
}

describe("a folded operation name through the run tools", () => {
  it("is refused by orca_run_write, so an exact deny pattern cannot be passed by folding", async () => {
    const folded = await runTool(
      "orca_run_write",
      { operation: "cli:search flaky" },
      { tier: "full", deny: DENY_SEARCH },
    );
    const canonical = await runTool(
      "orca_run_write",
      { operation: "cli:search", positionals: ["flaky"] },
      { tier: "full", deny: DENY_SEARCH },
    );

    expect([outcomeOf(folded.result), folded.backendCalls]).toEqual(["invalid_arguments", 0]);
    expect(outcomeOf(canonical.result)).toEqual(["policy_denied", "denied_by_pattern"]);
  });

  it("is refused by orca_run_read with the gate's sentence and no search hint", async () => {
    const folded = await runTool(
      "orca_run_read",
      { operation: "cli:search flaky" },
      { tier: "full", deny: DENY_SEARCH },
    );

    expect(errorOf(folded.result)).toMatchObject({
      code: "invalid_arguments",
      message: foldedNameMessage("search"),
    });
  });

  it("is refused unasked at full-confirm, where its destructive canonical form is asked", async () => {
    const folded = await runTool(
      "orca_run_write",
      { operation: "cli:automations remove auto-1" },
      { tier: "full-confirm" },
    );
    const canonical = await runTool(
      "orca_run_write",
      { operation: "cli:automations remove", positionals: ["auto-1"] },
      { tier: "full-confirm" },
    );

    expect(outcomeOf(folded.result)).toBe("invalid_arguments");
    expect(outcomeOf(canonical.result)).toEqual(["policy_denied", "confirmation_unavailable"]);
  });

  it("is refused for a self command, and recorded as a refusal before the decision", async () => {
    const folded = await runTool(
      "orca_run_write",
      { operation: "cli:artifacts delete art-1" },
      { tier: "full" },
    );

    expect([outcomeOf(folded.result), folded.backendCalls]).toEqual(["invalid_arguments", 0]);
    expect(folded.events.map((event) => event.kind)).toEqual(["outcome"]);
  });

  it("refuses a name holding a flag-like word before the gate, recording nothing", async () => {
    const flagged = await runTool(
      "orca_run_write",
      { operation: "cli:account add --answer=FAKE-answer-value" },
      { tier: "full" },
    );

    expect(outcomeOf(flagged.result)).toBe("invalid_arguments");
    expect(JSON.stringify(flagged.result)).not.toContain("FAKE-answer-value");
    expect([flagged.events, flagged.backendCalls]).toEqual([[], 0]);
  });
});
