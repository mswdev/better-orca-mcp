import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { CliArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent } from "../audit-event.js";
import type { ConfirmationOutcome } from "../confirmation.js";
import type { PolicyCall, PolicyExecution } from "../gate.js";
import type { Tier, TransportMode } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";

/*
 * A `cli:` operation whose name carries a positional: a name that is not itself a command, but of
 * which a proper prefix is one (`cli:search flaky`). Orca runs that prefix with the other words as
 * its positionals. Each case calls the real gate with the folded spelling and with its canonical
 * form, the command named and the words passed as positionals.
 */

const SECRET = "FAKE-secret-value-41b7";

/** What one call came to, and what the gate did on the way. */
interface Seen {
  readonly execution: PolicyExecution;
  readonly backendCalls: number;
  readonly confirmations: number;
  readonly events: readonly AuditEvent[];
}

/** One call through the real gate, with a fake backend, an audit sink and a confirm function. */
async function callGate(
  spelling: { readonly operation: string; readonly args?: Partial<Omit<CliArgs, "kind">> },
  setting: { readonly tier: Tier; readonly mode?: TransportMode; readonly deny?: string[] },
): Promise<Seen> {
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
  let confirmations = 0;
  const confirm = async (): Promise<ConfirmationOutcome> => {
    confirmations += 1;
    return "confirmed";
  };
  const mode = setting.mode ?? "stdio";
  const call: PolicyCall = {
    auth: { scheme: mode === "stdio" ? "stdio" : "bearer", clientId: "c-1", tier: setting.tier },
    mode,
    tool: "orca_run_write",
    origin: "tool",
    target: createLocalTarget(),
    operation: parseOperationAddress(spelling.operation),
    args: { kind: "cli", positionals: [], flags: {}, ...spelling.args },
    options: { answerRun: new AnswerTurns().open() },
    confirm,
  };
  const execution = await gate.execute(call);
  return { execution, backendCalls: backend.requests.length, confirmations, events };
}

/** The outcome of an execution in a word: `ran`, the denial's reason or the failure's code. */
function outcomeOf(seen: Seen): string {
  const { execution } = seen;
  if (execution.status === "denied") {
    return execution.decision.reason;
  }
  return execution.status === "succeeded" ? "ran" : execution.error.code;
}

describe("a name that folds a positional into a command, at the gate", () => {
  it("is not stopped by an exact deny pattern on its command", async () => {
    const deny = ["cli:search"];

    const folded = await callGate({ operation: "cli:search flaky" }, { tier: "full", deny });
    const canonical = await callGate(
      { operation: "cli:search", args: { positionals: ["flaky"] } },
      { tier: "full", deny },
    );

    expect([outcomeOf(folded), folded.backendCalls]).toEqual(["ran", 1]);
    expect([outcomeOf(canonical), canonical.backendCalls]).toEqual(["denied_by_pattern", 0]);
  });

  it("is unclassified, so a destructive command at full-confirm is refused unasked", async () => {
    const folded = await callGate(
      { operation: "cli:automations remove auto-1" },
      { tier: "full-confirm" },
    );
    const canonical = await callGate(
      { operation: "cli:automations remove", args: { positionals: ["auto-1"] } },
      { tier: "full-confirm" },
    );

    expect([outcomeOf(folded), folded.confirmations]).toEqual(["unclassified", 0]);
    expect([outcomeOf(canonical), canonical.confirmations]).toEqual(["ran", 1]);
  });

  it("runs a self command at full over stdio, and is uncatalogued over HTTP", async () => {
    const operation = "cli:artifacts delete art-1";

    const stdio = await callGate({ operation }, { tier: "full" });
    const http = await callGate({ operation }, { tier: "full", mode: "http" });

    expect(outcomeOf(stdio)).toBe("ran");
    expect(outcomeOf(http)).toBe("uncatalogued_over_http");
  });

  it("is recorded under the name as given, unclassified, with its secret flag masked", async () => {
    const seen = await callGate(
      { operation: "cli:bot tools connect github", args: { flags: { finish: SECRET } } },
      { tier: "full" },
    );

    const decision = seen.events.find((event) => event.kind === "decision");
    expect(decision).toMatchObject({
      call: { operation: { surface: "cli", name: "bot tools connect github" } },
      decision: { allowed: true },
      args: { flags: { finish: "[redacted]" } },
    });
    expect(JSON.stringify(seen.events)).not.toContain(SECRET);
  });

  it("leaves a name with no known prefix unclassified, as before", async () => {
    const operation = "cli:not-a-command now";

    const full = await callGate({ operation }, { tier: "full" });
    const confirmTier = await callGate({ operation }, { tier: "full-confirm" });

    expect(outcomeOf(full)).toBe("ran");
    expect(outcomeOf(confirmTier)).toBe("unclassified");
  });
});
