import { describe, expect, it } from "vitest";
import type { AuditEvent } from "../../policy/audit-event.js";
import { TIERS, TRANSPORT_MODES } from "../../policy/tier.js";
import {
  loadRecordedResult,
  RECORDED_ISO_TIME,
} from "../../test-support/agents/recorded-answers.js";
import {
  type AgentRows,
  backendByOperation,
  CHAT_REFERENCE,
  CHAT_SESSION_ID,
  chatAgent,
  inventoryAnswers,
  inventoryData,
  realGateAt,
  TERMINAL_HANDLE,
  TERMINAL_REFERENCE,
  terminalAgent,
} from "../../test-support/gate/agent-fakes.js";
import {
  answerByOperation,
  denied,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  type GateAnswer,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import {
  MAX_MESSAGE_BYTES,
  ORCA_AGENT_SEND_TOOL,
  ORCA_AGENT_SEND_TOOL_NAME,
} from "./orca-agent-send.js";

const TARGETS = new FakeTargetRegistry([pairedTarget("alpha")]);
const ACCEPTED = loadRecordedResult("agent-send-accepted") as { receipt: Record<string, unknown> };
const MAIL_SENT = loadRecordedResult("orchestration-send-delivered");
const MAIL_HELD = loadRecordedResult("orchestration-send-held");

/** A gate over an inventory of one agent, answering the sends given. */
function gateFor(agent: AgentRows, sends: Record<string, GateAnswer> = {}): FakePolicyGate {
  return new FakePolicyGate(answerByOperation({ ...inventoryAnswers([agent]), ...sends }));
}

/** Sends a message through the tool. */
function send(gate: FakePolicyGate, agent: string, message = "hello") {
  return callToolOnce(
    { tools: [ORCA_AGENT_SEND_TOOL], gate, targets: TARGETS },
    ORCA_AGENT_SEND_TOOL_NAME,
    {
      target: "alpha",
      agent,
      message,
    },
  );
}

/** The command paths the gate executed, in order. */
function commandsOf(gate: FakePolicyGate): string[] {
  return gate.calls.map((call) => call.operation.name);
}

/** The flags of the one call to a command. */
function flagsOf(gate: FakePolicyGate, command: string): unknown {
  const args = gate.calls.find((call) => call.operation.name === command)?.args;
  return args?.kind === "cli" ? args.flags : undefined;
}

describe("orca_agent_send to a chat", () => {
  it("sends with agent send, by the chat's session id, and reports acceptance only", async () => {
    const gate = gateFor(chatAgent(), { "agent send": (call) => succeeded(call, ACCEPTED) });

    const result = await send(gate, CHAT_REFERENCE, "--now do it\nsecond line");

    expect(result.structuredContent).toEqual({
      target: "alpha",
      agent: CHAT_REFERENCE,
      kind: "chat",
      status: "accepted",
      requestId: ACCEPTED.receipt.requestId,
      stage: "submitted",
      warnings: [],
    });
    expect(flagsOf(gate, "agent send")).toEqual({
      id: CHAT_SESSION_ID,
      text: "--now do it\nsecond line",
    });
  });

  it.each([
    ["admitted_queued", "queued"],
    ["admitted_later", "admitted_later"],
  ])("reports the stage %s as %s", async (delivery, stage) => {
    const answer = { ...ACCEPTED, receipt: { ...ACCEPTED.receipt, delivery } };
    const gate = gateFor(chatAgent(), { "agent send": (call) => succeeded(call, answer) });

    const result = await send(gate, CHAT_REFERENCE);

    expect(result.structuredContent?.stage).toBe(stage);
  });

  it("refuses when only mail is allowed, after resolving, without sending", async () => {
    const gate = new FakePolicyGate(
      answerByOperation(inventoryAnswers([chatAgent()])),
      (request) =>
        request.operation.name === "agent send"
          ? { allowed: false, reason: "denied_by_pattern", message: "Denied by pattern." }
          : { allowed: true, operationClass: "message", confirmedByHuman: false },
    );

    const result = await send(gate, CHAT_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", effect: "none" });
    expect(commandsOf(gate)).toEqual(["agent list", "worktree ps"]);
  });
});

describe("orca_agent_send to a terminal agent", () => {
  it("sends mail to its terminal, leaving the sender to the backend, and reports warnings by code", async () => {
    const gate = gateFor(terminalAgent(), {
      "orchestration send": (call) => succeeded(call, MAIL_SENT),
    });

    const result = await send(gate, TERMINAL_REFERENCE, "the body");

    expect(result.structuredContent).toEqual({
      target: "alpha",
      agent: TERMINAL_REFERENCE,
      kind: "terminal",
      status: "accepted",
      held: false,
      warnings: ["legacy_terminal_recipient"],
      sentAt: RECORDED_ISO_TIME,
    });
    const mail = { to: TERMINAL_HANDLE, subject: "Message from better-orca-mcp", body: "the body" };
    expect(flagsOf(gate, "orchestration send")).toEqual(mail);
    expect(commandsOf(gate)).not.toContain("terminal send");
    expect(gate.authorizations.map((request) => request.args)).toEqual([
      { kind: "cli", positionals: [], flags: mail },
    ]);
  });

  it("reports held mail with its reason", async () => {
    const gate = gateFor(terminalAgent(), {
      "orchestration send": (call) => succeeded(call, MAIL_HELD),
    });

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(result.structuredContent).toMatchObject({
      held: true,
      heldReason: "recipient_delivery_held",
    });
  });

  it.each([
    ["no stored message", {}],
    ["a stored time not in ISO form", { message: { id: "msg_1", created_at: "yesterday" } }],
  ])("leaves sentAt out for %s", async (_name, answer) => {
    const gate = gateFor(terminalAgent(), {
      "orchestration send": (call) => succeeded(call, answer),
    });

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(result.structuredContent).toMatchObject({ held: false, warnings: [] });
    expect(result.structuredContent?.sentAt).toBeUndefined();
  });

  it("refuses a terminal not reported as hosting a live agent, sending nothing", async () => {
    const gate = gateFor(terminalAgent({ live: false }));

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "agent_not_live", effect: "none" });
    expect(commandsOf(gate)).toEqual(["agent list", "worktree ps"]);
  });

  it("refuses when only agent send is allowed, without sending", async () => {
    const gate = new FakePolicyGate(
      answerByOperation(inventoryAnswers([terminalAgent()])),
      (request) =>
        request.operation.name === "orchestration send"
          ? { allowed: false, reason: "denied_by_pattern", message: "Denied by pattern." }
          : { allowed: true, operationClass: "message", confirmedByHuman: false },
    );

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "policy_denied" });
    expect(commandsOf(gate)).toEqual(["agent list", "worktree ps"]);
  });
});

describe("orca_agent_send, refused or failed", () => {
  it("refuses an over-long message before any call", async () => {
    const gate = gateFor(chatAgent());

    const result = await send(gate, CHAT_REFERENCE, "x".repeat(MAX_MESSAGE_BYTES + 1));

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect([gate.calls, gate.authorizations]).toEqual([[], []]);
  });

  it("refuses a message with an escape sequence before any call", async () => {
    const gate = gateFor(chatAgent());

    const result = await send(gate, CHAT_REFERENCE, "hi\u001b[2J");

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(gate.calls).toEqual([]);
  });

  it("refuses a reference not in either form before any call", async () => {
    const gate = gateFor(chatAgent());

    const result = await send(gate, "--to=group:all");

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(gate.calls).toEqual([]);
  });

  it("reports an agent the target does not have", async () => {
    const gate = gateFor(chatAgent());

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "agent_not_found" });
  });

  it("refuses an agent of a kind it does not know, sending nothing", async () => {
    const agent = chatAgent();
    const gate = gateFor({ list: { ...agent.list, kind: "browser" } });

    const result = await send(gate, CHAT_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "not_supported", effect: "none" });
  });

  it("says a send that timed out may have happened", async () => {
    const gate = gateFor(chatAgent(), { "agent send": () => failed("timeout") });

    const result = await send(gate, CHAT_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "timeout", effect: "unknown", retryable: false });
  });

  it("says Orca's refusal sent nothing", async () => {
    const gate = gateFor(terminalAgent(), {
      "orchestration send": () => failed("orca_error", { orcaCode: "recipient_not_found" }),
    });

    const result = await send(gate, TERMINAL_REFERENCE);

    expect(errorOf(result)).toMatchObject({
      code: "orca_error",
      orcaCode: "recipient_not_found",
      effect: "none",
    });
  });

  it("refuses after finding the agent and before sending, when the send is not allowed", async () => {
    const gate = new FakePolicyGate(answerByOperation(inventoryAnswers([chatAgent()])), () => ({
      allowed: false,
      reason: "tier",
      message: "Not at this tier.",
    }));

    const result = await send(gate, CHAT_REFERENCE);

    expect(errorOf(result)).toMatchObject({
      code: "policy_denied",
      reason: "tier",
      effect: "none",
    });
    expect(commandsOf(gate)).toEqual(["agent list", "worktree ps"]);
    expect(gate.authorizations.map((request) => request.args)).toEqual([
      { kind: "cli", positionals: [], flags: { id: CHAT_SESSION_ID, text: "hello" } },
    ]);
  });

  it("reports a failed inventory", async () => {
    const gate = new FakePolicyGate(() => denied("target_not_allowed"));

    const result = await send(gate, CHAT_REFERENCE);

    expect(errorOf(result)).toMatchObject({ code: "unknown_target" });
  });
});

describe("orca_agent_send through the real policy gate", () => {
  const cases = TIERS.flatMap((tier) => TRANSPORT_MODES.map((mode) => [tier, mode] as const));

  it.each(cases)("at %s over %s sends only when the tier allows message", async (tier, mode) => {
    const backend = backendByOperation({ ...inventoryData([chatAgent()]), "agent send": ACCEPTED });
    const setup: ToolServerSetup = {
      tools: [ORCA_AGENT_SEND_TOOL],
      gate: realGateAt(tier, backend),
      targets: TARGETS,
      tier,
      mode,
    };

    const result = await callToolOnce(setup, ORCA_AGENT_SEND_TOOL_NAME, {
      target: "alpha",
      agent: CHAT_REFERENCE,
      message: "hello",
    });

    const commands = backend.requests.map((request) => request.operation.name);
    if (tier === "observe") {
      expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "tier" });
      expect(commands).toEqual(["agent list", "worktree ps"]);
    } else {
      expect(result.structuredContent).toMatchObject({ status: "accepted" });
      expect(commands).toEqual(["agent list", "worktree ps", "agent send"]);
    }
  });

  it.each(cases)(
    "at %s over %s mails a terminal agent only when the tier allows message",
    async (tier, mode) => {
      const backend = backendByOperation({
        ...inventoryData([terminalAgent()]),
        "orchestration send": MAIL_SENT,
      });

      const result = await callToolOnce(
        {
          tools: [ORCA_AGENT_SEND_TOOL],
          gate: realGateAt(tier, backend),
          targets: TARGETS,
          tier,
          mode,
        },
        ORCA_AGENT_SEND_TOOL_NAME,
        { target: "alpha", agent: TERMINAL_REFERENCE, message: "hello" },
      );

      const commands = backend.requests.map((request) => request.operation.name);
      if (tier === "observe") {
        expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "tier" });
        expect(commands).toEqual(["agent list", "worktree ps"]);
      } else {
        expect(result.structuredContent).toMatchObject({ status: "accepted", kind: "terminal" });
        expect(commands).toEqual(["agent list", "worktree ps", "orchestration send"]);
      }
    },
  );
});

describe("orca_agent_send: a terminal agent at the message and observe tiers", () => {
  /** Mails the terminal agent through the real gate at a tier, recording the audit events. */
  async function mailAt(tier: "message" | "observe") {
    const backend = backendByOperation({
      ...inventoryData([terminalAgent()]),
      "orchestration send": MAIL_SENT,
    });
    const events: AuditEvent[] = [];
    const gate = realGateAt(tier, backend, events);
    const setup = { tools: [ORCA_AGENT_SEND_TOOL], gate, targets: TARGETS, tier };
    const input = { target: "alpha", agent: TERMINAL_REFERENCE, message: "hello" };
    const result = await callToolOnce(setup, ORCA_AGENT_SEND_TOOL_NAME, input);
    return { result, backend, events };
  }

  it("lets a message-tier caller mail a terminal agent", async () => {
    const { result, backend } = await mailAt("message");

    expect(result.structuredContent).toMatchObject({ status: "accepted", kind: "terminal" });
    expect(backend.requests.map((request) => request.operation.name)).toContain(
      "orchestration send",
    );
  });

  it("refuses an observe-tier caller, sends nothing and audits the refusal with its arguments", async () => {
    const { result, backend, events } = await mailAt("observe");

    expect(errorOf(result)).toMatchObject({ code: "policy_denied", reason: "tier" });
    expect(backend.requests.map((request) => request.operation.name)).not.toContain(
      "orchestration send",
    );
    const refusal = events.find(
      (event) => event.kind === "decision" && event.call.operation.name === "orchestration send",
    );
    expect(refusal).toMatchObject({
      decision: { allowed: false, reason: "tier", operationClass: "message" },
      args: { flags: { to: TERMINAL_HANDLE } },
    });
  });
});
