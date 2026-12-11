import { describe, expect, it } from "vitest";
import { ORCHESTRATION_SENDER_LABEL } from "../../../../backend/cli/routed/command-pinning.js";
import { loadRecordedResult } from "../../../../test-support/agents/recorded-answers.js";
import { buildCliArgs, CuratedArgumentError } from "../../curated-operation.js";
import { AGENT_SEND_OPERATION, AgentSendAnswerSchema } from "./agent-send.js";
import { AGENT_WAIT_OPERATION, AgentWaitAnswerSchema } from "./agent-wait.js";
import {
  MAIL_SUBJECT,
  ORCHESTRATION_SEND_OPERATION,
  OrchestrationSendAnswerSchema,
} from "./orchestration-send.js";
import { TERMINAL_SEND_OPERATION, TerminalSendAnswerSchema } from "./terminal-send.js";

const SESSION_ID = "00000000-0000-4000-8000-0000000000a1";
const HANDLE = "term_00000000-0000-4000-8000-0000000000a2";

describe("agent send", () => {
  it("passes the session id and the text as flags, the text whole even when it looks like a flag", () => {
    const args = buildCliArgs(AGENT_SEND_OPERATION, {
      flags: { id: SESSION_ID, text: "--environment=other\nsecond line" },
    });

    expect(args).toEqual({
      kind: "cli",
      positionals: [],
      flags: { id: SESSION_ID, text: "--environment=other\nsecond line" },
    });
  });

  it.each(["--now", "retry-request"])("refuses the flag %s", (flag) => {
    expect(() =>
      buildCliArgs(AGENT_SEND_OPERATION, { flags: { id: SESSION_ID, text: "x", [flag]: true } }),
    ).toThrow(CuratedArgumentError);
  });

  it("refuses a terminal handle as the session id", () => {
    expect(() => buildCliArgs(AGENT_SEND_OPERATION, { flags: { id: HANDLE, text: "x" } })).toThrow(
      CuratedArgumentError,
    );
  });

  it("reads the recorded accepted answer", () => {
    const answer = AgentSendAnswerSchema.parse(loadRecordedResult("agent-send-accepted"));

    expect(answer.receipt.delivery).toBe("admitted_submitted");
  });

  it("refuses an answer whose request id is not a UUID", () => {
    const recorded = loadRecordedResult("agent-send-accepted") as { receipt: object };
    const answer = { ...recorded, receipt: { ...recorded.receipt, requestId: "--retry" } };

    expect(AgentSendAnswerSchema.safeParse(answer).success).toBe(false);
  });
});

describe("agent wait", () => {
  it("passes the request id and the timeout as flags", () => {
    const args = buildCliArgs(AGENT_WAIT_OPERATION, {
      flags: { "request-id": SESSION_ID, timeout: "15" },
    });

    expect(args.flags).toEqual({ "request-id": SESSION_ID, timeout: "15" });
  });

  it.each(["0", "1000", "1.5"])("refuses the timeout %s", (timeout) => {
    expect(() =>
      buildCliArgs(AGENT_WAIT_OPERATION, { flags: { "request-id": SESSION_ID, timeout } }),
    ).toThrow(CuratedArgumentError);
  });

  it.each(["agent-wait-done", "agent-wait-failed", "agent-wait-blocked-on-question"])(
    "reads the recorded answer %s",
    (name) => {
      expect(AgentWaitAnswerSchema.safeParse(loadRecordedResult(name)).success).toBe(true);
    },
  );

  it("keeps a verdict word it does not know, for the tool to judge", () => {
    const answer = AgentWaitAnswerSchema.parse({ requestId: SESSION_ID, status: "sleeping" });

    expect(answer.status).toBe("sleeping");
  });
});

describe("orchestration send", () => {
  const flags = { to: HANDLE, subject: MAIL_SUBJECT, body: "hello" };

  it("passes the fixed subject and leaves the sender to the backend", () => {
    expect(buildCliArgs(ORCHESTRATION_SEND_OPERATION, { flags }).flags).toEqual(flags);
  });

  it.each([
    ["a sender, which the backend sets", { from: HANDLE }],
    ["the server's own sender label", { from: ORCHESTRATION_SENDER_LABEL }],
    ["another subject", { subject: "urgent" }],
    ["a group recipient", { to: "group:all" }],
    ["a Run recipient", { to: "run:run_1" }],
    ["a message type", { type: "escalation" }],
  ])("refuses %s", (_name, change) => {
    expect(() =>
      buildCliArgs(ORCHESTRATION_SEND_OPERATION, { flags: { ...flags, ...change } }),
    ).toThrow(CuratedArgumentError);
  });

  it.each(["orchestration-send-delivered", "orchestration-send-held"])(
    "reads the recorded answer %s",
    (name) => {
      const answer = OrchestrationSendAnswerSchema.parse(loadRecordedResult(name));

      expect(answer.warnings?.length).toBeGreaterThan(0);
    },
  );

  it("reads an answer in another of Orca's shapes", () => {
    expect(OrchestrationSendAnswerSchema.safeParse({ relay: {} }).success).toBe(true);
  });
});

describe("terminal send", () => {
  it("types text, or sends Enter alone", () => {
    const text = buildCliArgs(TERMINAL_SEND_OPERATION, { flags: { terminal: HANDLE, text: "1" } });
    const enter = buildCliArgs(TERMINAL_SEND_OPERATION, {
      flags: { terminal: HANDLE, enter: true },
    });

    expect([text.flags, enter.flags]).toEqual([
      { terminal: HANDLE, text: "1" },
      { terminal: HANDLE, enter: true },
    ]);
  });

  it.each(["interrupt", "wait-submit", "retry-request"])("refuses --%s", (flag) => {
    expect(() =>
      buildCliArgs(TERMINAL_SEND_OPERATION, { flags: { terminal: HANDLE, [flag]: true } }),
    ).toThrow(CuratedArgumentError);
  });

  it("refuses a terminal that is not a handle", () => {
    expect(() =>
      buildCliArgs(TERMINAL_SEND_OPERATION, { flags: { terminal: "focused", text: "x" } }),
    ).toThrow(CuratedArgumentError);
  });

  it.each(["terminal-send-raw-at-permission", "terminal-send-submitted"])(
    "reads the recorded answer %s",
    (name) => {
      expect(TerminalSendAnswerSchema.parse(loadRecordedResult(name)).send.accepted).toBe(true);
    },
  );
});
