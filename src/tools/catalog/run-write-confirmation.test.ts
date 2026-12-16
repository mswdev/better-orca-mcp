import { afterEach, describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { ProtocolEra } from "../../server.js";
import { FakeBackend, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectToolClient,
  type ElicitationAnswer,
  errorOf,
  type ReceivedToolResult,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import { MAX_PROMPT_PARAMETERS_LENGTH, MAX_PROMPT_VALUE_LENGTH } from "./human-confirmation.js";
import { ORCA_RUN_WRITE_TOOL, TOO_LONG_TO_SHOW } from "./orca-run-write.js";

/**
 * Confirmation of a destructive call in the `full-confirm` tier, through MCP elicitation, with a
 * real client of each protocol era and the real policy gate over a fake backend.
 */

const ERAS: readonly ProtocolEra[] = ["modern", "legacy"];
const DESTRUCTIVE_CALL = {
  target: "local",
  operation: "cli:terminal close",
  flags: { terminal: "term-1" },
};

const ACCEPT: ElicitationAnswer = () => ({ action: "accept", content: { confirm: true } });
const DECLINE: ElicitationAnswer = () => ({ action: "decline" });

const clients: ToolClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.close();
  }
});

/** A gate at `full-confirm` over a fake backend, and a connected client of an era. */
async function connect(era: ProtocolEra, elicitation?: ElicitationAnswer) {
  const events: AuditEvent[] = [];
  const backend = new FakeBackend((_request: BackendRequest) => ({ closed: true }));
  const gate = new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: "full-confirm",
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: { record: async (event) => void events.push(event) },
  });
  const connected = await connectToolClient({
    tools: [ORCA_RUN_WRITE_TOOL],
    gate,
    targets: new FakeTargetRegistry([createLocalTarget()]),
    tier: "full-confirm",
    era,
    ...(elicitation === undefined ? {} : { elicitation }),
  });
  clients.push(connected);
  return { ...connected, backend, events };
}

/** Calls orca_run_write once with the given arguments. */
async function runWrite(client: ToolClient, args: Record<string, unknown> = DESTRUCTIVE_CALL) {
  return (await client.client.callTool({
    name: "orca_run_write",
    arguments: args,
  })) as ReceivedToolResult;
}

/** The reasons of the decisions recorded, in order. */
function decisionsOf(events: readonly AuditEvent[]): string[] {
  return events
    .filter((event) => event.kind === "decision")
    .map((event) => (event.decision.allowed ? "allowed" : event.decision.reason));
}

describe.each(ERAS)("orca_run_write confirmation, %s client", (era) => {
  it("runs a destructive call the person approved", async () => {
    const world = await connect(era, ACCEPT);

    const result = await runWrite(world);

    expect(result.structuredContent).toMatchObject({
      operationClass: "destructive",
      confirmedByHuman: true,
      untrusted: { closed: true },
    });
    expect(world.backend.requests).toHaveLength(1);
    expect(world.prompts).toHaveLength(1);
    expect(decisionsOf(world.events)).toEqual(["confirmation_pending", "allowed"]);
  });

  it("asks with the operation, target, class and arguments, written by the server", async () => {
    const world = await connect(era, ACCEPT);

    await runWrite(world);

    const [prompt] = world.prompts;
    expect(prompt).toContain("Command: cli:terminal close");
    expect(prompt).toContain("Target: local");
    expect(prompt).toContain("Class: destructive");
    expect(prompt).toContain('--terminal="term-1"');
  });

  it("does not run a call the person declined", async () => {
    const world = await connect(era, DECLINE);

    const result = await runWrite(world);

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "confirmation_declined",
    });
    expect(world.backend.requests).toEqual([]);
    expect(decisionsOf(world.events)).toEqual(["confirmation_pending", "confirmation_declined"]);
  });

  it.each([
    ["cancelled", { action: "cancel" }],
    ["accepted without the box ticked", { action: "accept", content: { confirm: false } }],
    ["accepted with a string for the box", { action: "accept", content: { confirm: "true" } }],
  ] as const)("does not run a call the person %s", async (_label, answer) => {
    const world = await connect(era, () => answer);

    const result = await runWrite(world);

    expect(errorOf(result)).toMatchObject({ reason: "confirmation_declined" });
    expect(world.backend.requests).toEqual([]);
  });

  it("answers confirmation_unavailable to a client that cannot prompt, sending no prompt", async () => {
    const world = await connect(era);

    const result = await runWrite(world);

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "confirmation_unavailable",
    });
    expect(world.backend.requests).toEqual([]);
    expect(decisionsOf(world.events)).toEqual(["confirmation_unavailable"]);
  });

  it("never counts a confirm argument: the tool has none", async () => {
    const world = await connect(era, ACCEPT);

    const result = await runWrite(world, { ...DESTRUCTIVE_CALL, confirm: true });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(world.prompts).toEqual([]);
    expect(world.backend.requests).toEqual([]);
  });

  it("never asks about a call a prompt cannot show in full, and does not run it", async () => {
    const world = await connect(era, ACCEPT);
    const terminal = "t".repeat(MAX_PROMPT_VALUE_LENGTH + 1);

    const result = await runWrite(world, { ...DESTRUCTIVE_CALL, flags: { terminal } });

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "confirmation_unavailable",
      message: TOO_LONG_TO_SHOW,
    });
    expect(world.prompts).toEqual([]);
    expect(world.backend.requests).toEqual([]);
  });

  it("asks about a runtime method's call with its canonical parameters, and runs it as approved", async () => {
    const world = await connect(era, ACCEPT);
    const params = { worktree: "id:wt-1", force: true };

    const result = await runWrite(world, { target: "local", operation: "rpc:worktree.rm", params });

    expect(world.prompts).toHaveLength(1);
    expect(world.prompts[0]).toContain('Parameters: {"force":true,"worktree":"id:wt-1"}');
    expect(result.structuredContent).toMatchObject({ confirmedByHuman: true, backend: "native" });
    expect(world.backend.requests[0]?.args).toEqual({ kind: "rpc", params });
  });

  it("never asks about parameters a prompt cannot show in full, and does not run them", async () => {
    const world = await connect(era, ACCEPT);
    const worktree = "w".repeat(MAX_PROMPT_PARAMETERS_LENGTH);

    const result = await runWrite(world, {
      target: "local",
      operation: "rpc:worktree.rm",
      params: { worktree },
    });

    expect(errorOf(result)).toMatchObject({
      reason: "confirmation_unavailable",
      message: TOO_LONG_TO_SHOW,
    });
    expect(world.prompts).toEqual([]);
    expect(world.backend.requests).toEqual([]);
  });

  it("runs a call that needs no confirmation without asking", async () => {
    const world = await connect(era, ACCEPT);

    const result = await runWrite(world, { target: "local", operation: "cli:terminal create" });

    expect(result.structuredContent).toMatchObject({ confirmedByHuman: false });
    expect(world.prompts).toEqual([]);
  });
});

describe("orca_run_write confirmation, forged answers", () => {
  it("asks afresh when a retry carries an accepted answer with a forged ticket", async () => {
    const world = await connect("modern", DECLINE);

    const result = await world.client.request({
      method: "tools/call",
      params: {
        name: "orca_run_write",
        arguments: DESTRUCTIVE_CALL,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
        requestState: "v1.e30.AAAA",
      },
    });

    expect(world.prompts).toHaveLength(1);
    expect(errorOf(result)).toMatchObject({ reason: "confirmation_declined" });
    expect(world.backend.requests).toEqual([]);
  });

  it("asks afresh when a retry carries an accepted answer without a ticket", async () => {
    const world = await connect("modern", DECLINE);

    const result = await world.client.request({
      method: "tools/call",
      params: {
        name: "orca_run_write",
        arguments: DESTRUCTIVE_CALL,
        inputResponses: { confirm: { action: "accept", content: { confirm: true } } },
      },
    });

    expect(world.prompts).toHaveLength(1);
    expect(errorOf(result)).toMatchObject({ reason: "confirmation_declined" });
  });
});
