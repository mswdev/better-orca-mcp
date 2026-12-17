import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { CliArgs } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { FakeBackend } from "../../test-support/gate/gate-fakes.js";
import { buildAuditRecord } from "../audit/audit-record.js";
import type { AuditEvent } from "../audit-event.js";
import type { ConfirmationOutcome } from "../confirmation.js";
import type { PolicyCall, PolicyExecution } from "../gate.js";
import type { Tier, TransportMode } from "../tier.js";
import { createPolicyConfig } from "./policy-config.js";
import {
  AuditedPolicyGate,
  foldedNameMessage,
  INVALID_OPERATION_MESSAGE,
  MALFORMED_OPERATION_NAME,
} from "./policy-gate.js";

/*
 * A `cli:` operation whose name carries a positional: a name that is not itself a command, but of
 * which a proper prefix is one (`cli:search flaky`). Orca runs that prefix with the other words as
 * its positionals, so the gate refuses the spelling before it decides. Each case calls the real
 * gate with the folded spelling and with its canonical form, the command named and the words
 * passed as positionals.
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
    operation: toAddress(spelling.operation),
    args: { kind: "cli", positionals: [], flags: {}, ...spelling.args },
    options: { answerRun: new AnswerTurns().open() },
    confirm,
  };
  const execution = await gate.execute(call);
  return { execution, backendCalls: backend.requests.length, confirmations, events };
}

/** An address as written, parsed when it is well formed and kept as it is otherwise. */
function toAddress(operation: string): PolicyCall["operation"] {
  try {
    return parseOperationAddress(operation);
  } catch {
    return { surface: "cli", name: operation.slice("cli:".length) };
  }
}

/** The outcome of an execution in a word: `ran`, the denial's reason or the failure's code. */
function outcomeOf(seen: Seen): string {
  const { execution } = seen;
  if (execution.status === "denied") {
    return execution.decision.reason;
  }
  return execution.status === "succeeded" ? "ran" : execution.error.code;
}

/** The message of a failed execution, or undefined. */
function messageOf(seen: Seen): string | undefined {
  return seen.execution.status === "failed" ? seen.execution.error.message : undefined;
}

describe("a name that folds a positional into a command, at the gate", () => {
  it("is refused, so an exact deny pattern on its command cannot be passed by folding", async () => {
    const deny = ["cli:search"];

    const folded = await callGate({ operation: "cli:search flaky" }, { tier: "full", deny });
    const canonical = await callGate(
      { operation: "cli:search", args: { positionals: ["flaky"] } },
      { tier: "full", deny },
    );

    expect([outcomeOf(folded), folded.backendCalls]).toEqual(["invalid_arguments", 0]);
    expect([outcomeOf(canonical), canonical.backendCalls]).toEqual(["denied_by_pattern", 0]);
  });

  it("says to name the command and pass the words, quoting none of them", async () => {
    const seen = await callGate({ operation: "cli:search unusualword" }, { tier: "full" });

    expect(messageOf(seen)).toBe(foldedNameMessage("search"));
    expect(messageOf(seen)).toBe(
      "The operation name has words after the command cli:search; call cli:search and pass those words as positional arguments.",
    );
    expect(messageOf(seen)).not.toContain("unusualword");
  });

  it("is refused unasked at full-confirm, where its destructive canonical form is asked", async () => {
    const folded = await callGate(
      { operation: "cli:automations remove auto-1" },
      { tier: "full-confirm" },
    );
    const canonical = await callGate(
      { operation: "cli:automations remove", args: { positionals: ["auto-1"] } },
      { tier: "full-confirm" },
    );

    expect([outcomeOf(folded), folded.confirmations]).toEqual(["invalid_arguments", 0]);
    expect([outcomeOf(canonical), canonical.confirmations]).toEqual(["ran", 1]);
  });

  it("is refused for a self command over stdio and over HTTP, before the transport's rules", async () => {
    const operation = "cli:artifacts delete art-1";

    const stdio = await callGate({ operation }, { tier: "full" });
    const http = await callGate({ operation }, { tier: "full", mode: "http" });

    expect(outcomeOf(stdio)).toBe("invalid_arguments");
    expect(outcomeOf(http)).toBe("invalid_arguments");
  });

  it("is recorded as a refusal before the decision: its outcome, under the name as given", async () => {
    const seen = await callGate(
      { operation: "cli:bot tools connect github", args: { flags: { finish: SECRET } } },
      { tier: "full" },
    );

    expect(seen.events).toEqual([
      expect.objectContaining({
        kind: "outcome",
        call: expect.objectContaining({
          operation: { surface: "cli", name: "bot tools connect github" },
        }),
        outcome: "failed",
        errorCode: "invalid_arguments",
        durationMs: 0,
      }),
    ]);
    expect(JSON.stringify(seen.events)).not.toContain(SECRET);
  });

  it("leaves a name with no known prefix unclassified, as before", async () => {
    const operation = "cli:not-a-command now";

    const full = await callGate({ operation }, { tier: "full" });
    const confirmTier = await callGate({ operation }, { tier: "full-confirm" });

    expect(outcomeOf(full)).toBe("ran");
    expect(outcomeOf(confirmTier)).toBe("unclassified");
  });

  it("writes a folded name to the audit record within the record's bounds, redacted", async () => {
    const seen = await callGate({ operation: "cli:search flaky" }, { tier: "full" });

    const records = seen.events.map(buildAuditRecord);

    expect(records).toEqual([expect.objectContaining({ operation: "cli:search flaky" })]);
  });
});

describe("a name that holds a flag-like word, at the gate", () => {
  it("is refused as a malformed address before anything else, recorded as an outcome", async () => {
    const seen = await callGate(
      { operation: "cli:account add --answer=FAKE-answer-value" },
      { tier: "full" },
    );

    expect(outcomeOf(seen)).toBe("invalid_arguments");
    expect(messageOf(seen)).toBe(INVALID_OPERATION_MESSAGE);
    expect(seen.events.map((event) => event.kind)).toEqual(["outcome"]);
    expect(seen.backendCalls).toBe(0);
  });

  it("is written to the audit record without the caller's words", async () => {
    const seen = await callGate(
      { operation: "cli:account add --answer=FAKE-answer-value" },
      { tier: "full" },
    );

    const records = seen.events.map(buildAuditRecord);

    expect(records).toEqual([
      expect.objectContaining({ operation: `cli:${MALFORMED_OPERATION_NAME}` }),
    ]);
    expect(JSON.stringify(records)).not.toContain("FAKE-answer-value");
  });
});
