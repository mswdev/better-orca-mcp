import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { type OperationClass, parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget, type Target } from "../../fleet/target.js";
import { FakeBackend, pairedTarget } from "../../test-support/gate/gate-fakes.js";
import type { AuditEvent } from "../audit-event.js";
import type { ConfirmationPrompt } from "../confirmation.js";
import type { PolicyCall } from "../gate.js";
import type { Tier, TransportMode } from "../tier.js";
import { authorize } from "./authorize.js";
import { createPolicyConfig } from "./policy-config.js";
import { AuditedPolicyGate } from "./policy-gate.js";

/**
 * The class limit on a gate request: a caller that promises to do no more than read sets
 * `classLimit: "read"`, and the gate refuses any call whose applied class is another one, before
 * the tier matrix and before any confirmation prompt.
 */

const LOCAL = createLocalTarget();
const PAIRED = pairedTarget("paired");
const HANDLE = "term_00000000-0000-4000-8000-000000000001";

/** A policy config whose server tier allows everything. */
function buildConfig(deny?: string[]) {
  return createPolicyConfig({
    ORCA_MCP_TIER: "full",
    ORCA_MCP_TARGETS: undefined,
    ORCA_MCP_DENY: deny,
  });
}

const DEPENDENCIES = { lookup: getClassificationLookup(), config: buildConfig() };

/** One call limited to `read` unless told otherwise. */
interface LimitedCall {
  readonly operation: string;
  readonly flags?: Readonly<Record<string, string | true>>;
  readonly positionals?: readonly string[];
  readonly tier?: Tier;
  readonly mode?: TransportMode;
  readonly target?: Target;
  readonly classLimit?: OperationClass;
  readonly confirm?: PolicyCall["confirm"];
}

/** Builds the gate call. */
function buildCall(shape: LimitedCall): PolicyCall {
  const mode = shape.mode ?? "stdio";
  return {
    auth: {
      scheme: mode === "stdio" ? "stdio" : "bearer",
      clientId: "c",
      tier: shape.tier ?? "full",
    },
    mode,
    tool: "orca_test",
    origin: "tool",
    target: shape.target ?? LOCAL,
    operation: parseOperationAddress(`cli:${shape.operation}`),
    args: { kind: "cli", positionals: shape.positionals ?? [], flags: shape.flags ?? {} },
    classLimit: shape.classLimit ?? "read",
    ...(shape.confirm === undefined ? {} : { confirm: shape.confirm }),
    options: { answerRun: new AnswerTurns().open() },
  };
}

/** A gate over a fake backend, recording its audit events. */
function buildGate(config = buildConfig()) {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend(() => ({ ok: true }));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config,
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  return { gate, backend, events };
}

describe("a request limited to read", () => {
  it.each([
    ["stdio", LOCAL],
    ["stdio", PAIRED],
    ["http", PAIRED],
  ] as const)("runs a read call over %s at observe", async (mode, target) => {
    const call = buildCall({ operation: "worktree list", tier: "observe", mode, target });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({
      allowed: true,
      operationClass: "read",
    });
  });

  it("refuses a read operation raised to exec by a local-path flag, recording the raised class", async () => {
    const { gate, backend, events } = buildGate();
    const call = buildCall({
      operation: "drive read",
      positionals: ["ref-1"],
      flags: { download: "file-1" },
    });

    const execution = await gate.execute(call);

    expect(execution).toMatchObject({
      status: "denied",
      decision: { reason: "class_limit", operationClass: "exec" },
    });
    expect(backend.requests).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      decision: { reason: "class_limit", operationClass: "exec" },
    });
  });

  it("refuses a plain message, even in a tier that allows it", async () => {
    const call = buildCall({
      operation: "orchestration send",
      tier: "full",
      flags: { to: HANDLE, subject: "Status", body: "hello" },
    });

    const decision = await authorize(call, DEPENDENCIES);

    expect(decision).toMatchObject({
      allowed: false,
      reason: "class_limit",
      operationClass: "message",
    });
    expect(decision.allowed ? "" : decision.message).toBe(
      'This call is classed "message", and it was asked for by something that runs only "read" calls, so it did not run.',
    );
  });

  it("refuses an unclassified command over stdio in the full tier", async () => {
    const call = buildCall({ operation: "not-a-command", tier: "full" });

    const decision = await authorize(call, DEPENDENCIES);

    expect(decision).toMatchObject({ allowed: false, reason: "class_limit" });
    expect(decision).not.toHaveProperty("operationClass");
  });

  it("refuses a destructive call in the full-confirm tier without asking anyone", async () => {
    const prompts: ConfirmationPrompt[] = [];
    const call = buildCall({
      operation: "worktree rm",
      tier: "full-confirm",
      flags: { worktree: "id:wt-1" },
      confirm: async (prompt) => {
        prompts.push(prompt);
        return "confirmed";
      },
    });

    const decision = await authorize(call, DEPENDENCIES);

    expect(decision).toMatchObject({ allowed: false, reason: "class_limit" });
    expect(prompts).toEqual([]);
  });

  it("lets the operator's refusals and the arguments' refusals come first", async () => {
    const denied = buildCall({ operation: "orchestration send", flags: { to: HANDLE } });
    const badArguments = buildCall({ operation: "worktree list", flags: { "not-a-flag": "x" } });

    const byPattern = await authorize(denied, {
      ...DEPENDENCIES,
      config: buildConfig(["cli:orchestration *"]),
    });
    const byArguments = await authorize(badArguments, DEPENDENCIES);

    expect(byPattern).toMatchObject({ reason: "denied_by_pattern" });
    expect(byArguments).toMatchObject({ reason: "arguments_refused" });
  });

  it("comes before the tier: a write call at observe is refused for the limit", async () => {
    const call = buildCall({
      operation: "worktree set",
      tier: "observe",
      flags: { worktree: "id:wt-1", comment: "note" },
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({ reason: "class_limit" });
  });

  it("never allows what the tier refuses: a limit to exec still needs a tier that allows exec", async () => {
    const call = buildCall({
      operation: "drive read",
      tier: "message",
      positionals: ["ref-1"],
      flags: { download: "file-1" },
      classLimit: "exec",
    });

    expect(await authorize(call, DEPENDENCIES)).toMatchObject({
      reason: "tier",
      operationClass: "exec",
    });
  });
});
