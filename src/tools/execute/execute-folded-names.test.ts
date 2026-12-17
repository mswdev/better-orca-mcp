import { afterAll, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createLocalTarget } from "../../fleet/target.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";
import { FakeBackend, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { createOrcaExecuteTool } from "./orca-execute.js";

/*
 * A script's `orca.run` with an operation name that folds a positional into a command
 * (`cli:search flaky`), beside the same call spelled canonically.
 */

const TEST_TIMEOUT_MS = 30_000;

/** One `orca.run` call of the script: its operation and its arguments. */
type RunCall = readonly [operation: string, args?: Record<string, unknown>];

/** A script's view of one call: its status, then the gate's reason or the error's code. */
type CallOutcome = readonly [status: string, detail: string | undefined];

const opened: ToolClient[] = [];

afterAll(async () => {
  for (const client of opened.splice(0)) {
    await client.close();
  }
});

/** Runs one script of `orca.run` calls on the local target through the real gate. */
async function runScript(
  calls: readonly RunCall[],
  setting: { readonly tier: Tier; readonly deny?: string[] },
) {
  const backend = new FakeBackend(() => ({ ok: true }));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: setting.tier,
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: setting.deny,
    }),
    router: backend,
    audit: { record: async () => undefined },
  });
  const client = await connectToolClient({
    tools: [createOrcaExecuteTool()],
    gate,
    targets: new FakeTargetRegistry([createLocalTarget()]),
    tier: setting.tier,
  });
  opened.push(client);
  const script = `
    for (const [operation, args] of ${JSON.stringify(calls)}) {
      try { await orca.run("local", operation, args); } catch {}
    }`;
  const result = await client.client.callTool({ name: "orca_execute", arguments: { script } });
  const output = result.structuredContent as {
    calls: { status: string; reason?: string; error?: { code: string } }[];
  };
  const outcomes: CallOutcome[] = output.calls.map((call) => [
    call.status,
    call.reason ?? call.error?.code,
  ]);
  return { outcomes, backendCalls: backend.requests.length };
}

describe("a folded operation name through a script's orca.run", () => {
  it(
    "passes an exact deny pattern on its command",
    async () => {
      const seen = await runScript(
        [["cli:search flaky"], ["cli:search", { positionals: ["flaky"] }]],
        { tier: "full", deny: ["cli:search"] },
      );

      expect(seen.outcomes).toEqual([
        ["succeeded", undefined],
        ["refused", "denied_by_pattern"],
      ]);
      expect(seen.backendCalls).toBe(1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "is refused at full-confirm as unclassified where its canonical form is a destructive one",
    async () => {
      const seen = await runScript(
        [["cli:automations remove auto-1"], ["cli:automations remove", { positionals: ["a-1"] }]],
        { tier: "full-confirm" },
      );

      expect(seen.outcomes).toEqual([
        ["refused", "unclassified"],
        ["refused", "sandbox_destructive"],
      ]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a self command at full",
    async () => {
      const seen = await runScript([["cli:artifacts delete art-1"]], { tier: "full" });

      expect(seen.outcomes).toEqual([["succeeded", undefined]]);
    },
    TEST_TIMEOUT_MS,
  );
});
