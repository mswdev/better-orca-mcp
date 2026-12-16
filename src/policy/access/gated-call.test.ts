import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { ANSWER_CANCELLED_MESSAGE } from "../../backend/_shared/answer-limits.js";
import { AnswerRun, AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import { CliBackend } from "../../backend/cli/routed/cli-backend.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { loadEnv } from "../../config/env.js";
import { REDACTION_BUDGET, redactValue, WITHHELD } from "../../redaction.js";
import { EVERY_RUNTIME_SERVED, FakeCommandRunner } from "../../test-support/cli-fakes.js";
import {
  denied,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  manyWorktreesAnswer,
  pairedTarget,
  stdioAuth,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import {
  ORCA_WORKTREE_LIST_TOOL,
  ORCA_WORKTREE_LIST_TOOL_NAME,
} from "../../tools/worktrees/orca-worktree-list.js";
import { createPolicyConfig } from "../engine/policy-config.js";
import { AuditedPolicyGate } from "../engine/policy-gate.js";
import type { PolicyGate } from "../gate.js";
import type { CuratedOperation } from "./curated-operation.js";
import { CURATED_ANSWER_LIMIT_BYTES, callGated, type GatedCaller } from "./gated-call.js";
import { WORKTREE_PS_OPERATION } from "./operations/worktree-ps.js";

const TARGET = pairedTarget("alpha");
const STATUS = parseOperationAddress("cli:status");
const TIMEOUT_MS = 1234;

/** An operation answering `{ ok: true }`, with one flag. */
const PING: CuratedOperation<{ ok: boolean }> = {
  address: STATUS,
  positionals: [],
  flags: { lines: { kind: "value", pattern: /[0-9]+/ } },
  answer: z.object({ ok: z.boolean() }),
};

/** A caller for the given gate. */
function callerFor(gate: PolicyGate, extra: Partial<GatedCaller> = {}): GatedCaller {
  return { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool", ...extra };
}

describe("callGated", () => {
  it("passes the caller, target, operation and arguments to the gate, asking for the whole answer", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: true }));
    const signal = new AbortController().signal;

    await callGated(callerFor(gate, { signal }), {
      target: TARGET,
      operation: PING,
      input: { flags: { lines: "5" } },
      timeoutMs: TIMEOUT_MS,
    });

    expect(gate.calls).toEqual([
      {
        auth: stdioAuth(),
        mode: "stdio",
        tool: "test_tool",
        origin: "tool",
        target: TARGET,
        operation: STATUS,
        args: { kind: "cli", positionals: [], flags: { lines: "5" } },
        options: {
          outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
          timeoutMs: TIMEOUT_MS,
          signal,
          answerRun: expect.any(AnswerRun),
        },
      },
    ]);
    expect(gate.calls[0]).not.toHaveProperty("confirm");
  });

  it("keeps the caller's origin and leaves out an unset timeout and signal", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: true }));

    await callGated(callerFor(gate, { origin: "resource" }), { target: TARGET, operation: PING });

    expect(gate.calls[0]).toMatchObject({
      origin: "resource",
      options: { outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES, answerRun: expect.any(AnswerRun) },
    });
    expect(gate.calls[0]?.options).toEqual({
      outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
      answerRun: expect.any(AnswerRun),
    });
  });

  it("returns the parsed answer", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: true, extra: "ignored" }));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({ status: "succeeded", target: "alpha", answer: { ok: true } });
  });

  it("refuses arguments that break the operation's rules before the gate is called", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: true }));

    const outcome = await callGated(callerFor(gate), {
      target: TARGET,
      operation: PING,
      input: { flags: { environment: "other" } },
    });

    expect(gate.calls).toEqual([]);
    expect(outcome).toEqual({
      status: "failed",
      target: "alpha",
      failure: {
        code: "invalid_arguments",
        message: "A flag is not allowed for this operation.",
        operation: STATUS,
        retryable: false,
      },
    });
  });

  it("lets an unexpected error from the argument rules through", async () => {
    const broken = {
      ...PING,
      flags: Object.defineProperty({}, "lines", {
        enumerable: true,
        get: () => {
          throw new Error("broken rule");
        },
      }),
    };
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: true }));

    const attempt = callGated(callerFor(gate), {
      target: TARGET,
      operation: broken,
      input: { flags: { lines: "1" } },
    });

    await expect(attempt).rejects.toThrow("broken rule");
  });

  it("returns the gate's denial", async () => {
    const gate = new FakePolicyGate(() => denied("tier", "Not at this tier."));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({
      status: "denied",
      target: "alpha",
      operation: STATUS,
      reason: "tier",
      message: "Not at this tier.",
    });
  });

  it("returns a backend failure's client-safe fields", async () => {
    const gate = new FakePolicyGate(() =>
      failed("orca_error", { message: "Orca said no.", operation: STATUS, orcaCode: "not_found" }),
    );

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({
      status: "failed",
      target: "alpha",
      failure: {
        code: "orca_error",
        message: "Orca said no.",
        operation: STATUS,
        orcaCode: "not_found",
        retryable: false,
      },
    });
  });

  it("leaves out the operation and Orca code when the failure has none", async () => {
    const gate = new FakePolicyGate(() => failed("timeout"));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({
      status: "failed",
      target: "alpha",
      failure: {
        code: "timeout",
        message: "The call to Orca did not finish in time; it may have taken effect.",
        retryable: true,
      },
    });
  });

  it("refuses an answer the backend cut short", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, '{"ok":tr', true));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({
      status: "failed",
      target: "alpha",
      failure: {
        code: "unexpected_answer",
        message: "Orca's answer to cli:status is larger than this server reads at once.",
        operation: STATUS,
        retryable: false,
      },
    });
  });

  it("refuses an answer that does not match the schema, naming the operation", async () => {
    const gate = new FakePolicyGate((call) => succeeded(call, { ok: "yes" }));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toMatchObject({
      status: "failed",
      failure: { code: "unexpected_answer", operation: STATUS, retryable: false },
    });
    expect(outcome.status === "failed" && outcome.failure.message).toMatch(
      /^Orca answered cli:status in a form this server does not read/,
    );
  });

  it.each([
    ["an object", { withheld: WITHHELD }],
    ["a list", [WITHHELD]],
    ["a text", WITHHELD],
  ])("says why an answer withheld for its rows cannot be read: %s", async (_name, stand) => {
    const gate = new FakePolicyGate((call) => succeeded(call, stand));

    const outcome = await callGated(callerFor(gate), { target: TARGET, operation: PING });

    expect(outcome).toEqual({
      status: "failed",
      target: "alpha",
      failure: {
        code: "unexpected_answer",
        message: WITHHELD_ANSWER_MESSAGE,
        operation: STATUS,
        retryable: false,
      },
    });
  });
});

/** What a client is told of an answer withheld for its rows, for `cli:status`. */
const WITHHELD_ANSWER_MESSAGE =
  "Orca ran cli:status, but its answer has more rows than this server checks for secrets " +
  "(1,048,576), so it was withheld. Ask for less: a narrower path, a limit or a page. If the call " +
  "changes something, it has taken effect: check before you retry it.";

describe("an answer withheld for its rows, through a typed tool", () => {
  const opened: ToolClient[] = [];

  afterEach(async () => {
    for (const connection of opened.splice(0)) {
      await connection.close();
    }
  });

  it("is that target's error in orca_worktree_list, and the other target still lists", async () => {
    const small = { ...REDACTION_BUDGET, rows: 3 };
    const listing = manyWorktreesAnswer(2);
    const gate = new FakePolicyGate((call) =>
      succeeded(
        call,
        call.target.name === "alpha" ? redactValue(listing, "content", small) : listing,
      ),
    );
    const connection = await connectToolClient({
      tools: [ORCA_WORKTREE_LIST_TOOL],
      gate,
      targets: new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]),
      variables: {},
      tier: "observe",
    });
    opened.push(connection);

    const result = await connection.client.callTool({ name: ORCA_WORKTREE_LIST_TOOL_NAME });

    const output = result.structuredContent as { targets: Record<string, unknown>[] };
    expect(output.targets).toEqual([
      {
        name: "alpha",
        listed: false,
        error: {
          code: "unexpected_answer",
          message: WITHHELD_ANSWER_MESSAGE.replace("cli:status", "cli:worktree ps"),
          operation: "cli:worktree ps",
          retryable: false,
        },
      },
      { name: "beta", listed: true, complete: true, matchingCount: 2 },
    ]);
  });
});

describe("callGated through the real gate and CLI backend", () => {
  const env = loadEnv({ variables: {} });
  const WORKTREE_COUNT = 400;

  /** The real gate over a CLI backend whose CLI answers with the given result. */
  function realGate(result: unknown): AuditedPolicyGate {
    const runner = new FakeCommandRunner().answer({ result });
    const backend = new CliBackend({
      runner,
      actsOnThisMachine: () => false,
      defaults: {
        timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
        outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
      },
      served: EVERY_RUNTIME_SERVED,
    });
    return new AuditedPolicyGate({
      turns: new AnswerTurns(),
      lookup: getClassificationLookup(),
      config: createPolicyConfig({
        ORCA_MCP_TIER: "observe",
        ORCA_MCP_TARGETS: undefined,
        ORCA_MCP_DENY: undefined,
      }),
      router: new SurfaceBackendRouter({ cli: backend }),
      audit: { record: async () => undefined },
    });
  }

  it("reads a worktree listing far past the default output limit whole", async () => {
    const answer = manyWorktreesAnswer(WORKTREE_COUNT);
    expect(Buffer.byteLength(JSON.stringify(answer))).toBeGreaterThan(
      env.ORCA_MCP_OUTPUT_LIMIT_BYTES * 4,
    );

    const outcome = await callGated(callerFor(realGate(answer), { auth: stdioAuth("observe") }), {
      target: TARGET,
      operation: WORKTREE_PS_OPERATION,
    });

    expect(outcome.status).toBe("succeeded");
    expect(outcome.status === "succeeded" && outcome.answer.worktrees).toHaveLength(WORKTREE_COUNT);
  });
});

describe("callGated: a call cancelled after the backend answered", () => {
  it.each([
    ["a backend named the call", true],
    ["no backend named the call", false],
  ])("returns no answer and a non-retryable cancellation when %s", async (_label, isBound) => {
    const controller = new AbortController();
    const gate = new FakePolicyGate((call) => {
      if (isBound) {
        call.options?.answerRun?.bind({ target: TARGET.name, operation: STATUS });
      }
      controller.abort();
      return succeeded(call, { ok: true });
    });

    const outcome = await callGated(callerFor(gate, { signal: controller.signal }), {
      target: TARGET,
      operation: PING,
    });

    expect(outcome).toMatchObject({
      status: "failed",
      failure: { code: "cancelled", retryable: false, message: ANSWER_CANCELLED_MESSAGE },
    });
  });

  it("returns no answer when cancelled while the answer waits for the output's turn", async () => {
    const controller = new AbortController();
    const answer = {
      get ok() {
        controller.abort();
        return true;
      },
    };
    const gate = new FakePolicyGate((call) => {
      call.options?.answerRun?.markHeavy();
      return succeeded(call, answer);
    });

    const outcome = await callGated(callerFor(gate, { signal: controller.signal }), {
      target: TARGET,
      operation: PING,
    });

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "cancelled" } });
  });
});
