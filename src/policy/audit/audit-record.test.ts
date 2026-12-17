import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CLASSIFICATION_TABLE } from "../../catalog/classification-table.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { redactLogLine } from "../../logging.js";
import {
  ROW_BUDGET,
  STRICT_CHARACTER_BUDGET,
  WITHHELD,
  WITHHELD_TOO_LONG,
} from "../../redaction.js";
import type {
  AuditDecisionEvent,
  AuditedCall,
  AuditOutcomeEvent,
  AuditPageReadEvent,
  AuditStreamReadEvent,
  AuditSubscriptionEvent,
} from "../audit-event.js";
import { buildAuditRecord } from "./audit-record.js";
import { MAX_AUDIT_STRING_LENGTH } from "./bounded-value.js";

/** Base64url JSON of a pairing offer with fake values, as Orca builds a pairing code. */
const FAKE_CODE = Buffer.from(
  JSON.stringify({
    v: 2,
    endpoint: "ws://orca.example.com:6768",
    deviceToken: "fake-device-token-for-tests",
    publicKeyB64: "ZmFrZS1wdWJsaWMta2V5LWZvci10ZXN0cw",
  }),
).toString("base64url");
const FAKE_LINK = `orca://pair?code=${FAKE_CODE}`;
const FAKE_BEARER = "fake-bearer-value-0123456789";
const TIME = Date.UTC(2026, 0, 2, 3, 4, 5, 6);

const CALL: AuditedCall = {
  callId: "call-1",
  auth: { scheme: "oauth", clientId: "client-1", clientName: "Test client", tier: "full" },
  tool: "orca_terminal_send",
  origin: "tool",
  target: parseTargetName("build-server"),
  operation: parseOperationAddress("cli:terminal send"),
};

function decisionEvent(overrides: Partial<AuditDecisionEvent> = {}): AuditDecisionEvent {
  return {
    kind: "decision",
    time: TIME,
    call: CALL,
    decision: { allowed: true, operationClass: "exec", confirmedByHuman: false },
    args: { kind: "cli", positionals: ["ls"], flags: { terminal: "term_fake" } },
    ...overrides,
  };
}

function outcomeEvent(overrides: Partial<AuditOutcomeEvent> = {}): AuditOutcomeEvent {
  return {
    kind: "outcome",
    time: TIME,
    call: CALL,
    operationClass: "exec",
    outcome: "succeeded",
    durationMs: 42,
    ...overrides,
  };
}

describe("buildAuditRecord", () => {
  it("records an allowed decision with its arguments", () => {
    const record = buildAuditRecord(decisionEvent());

    expect(record).toEqual({
      time: "2026-01-02T03:04:05.006Z",
      event: "decision",
      callId: "call-1",
      client: { id: "client-1", scheme: "oauth", name: "Test client" },
      tool: "orca_terminal_send",
      origin: "tool",
      target: "build-server",
      operation: "cli:terminal send",
      class: "exec",
      decision: "allowed",
      confirmedByHuman: false,
      args: { kind: "cli", positionals: ["ls"], flags: { terminal: "term_fake" } },
    });
  });

  it("records a denial with its reason and a null class when unclassified", () => {
    const event = decisionEvent({
      decision: { allowed: false, reason: "unclassified", message: "no class" },
      call: { ...CALL, auth: { scheme: "none", clientId: "stdio", tier: "observe" } },
    });

    const record = buildAuditRecord(event);

    expect(record).toMatchObject({
      client: { id: "stdio", scheme: "none" },
      class: null,
      decision: "denied",
      reason: "unclassified",
    });
    expect(record).not.toHaveProperty("confirmedByHuman");
    expect(record.client).not.toHaveProperty("name");
  });

  it("writes no arguments for a denial made before they were known", () => {
    const { args: _unused, ...event } = decisionEvent({
      decision: { allowed: false, reason: "tier", message: "Not at this tier." },
    });

    const record = buildAuditRecord(event);

    expect(record).toMatchObject({ decision: "denied", reason: "tier" });
    expect(JSON.parse(JSON.stringify(record))).not.toHaveProperty("args");
  });

  it("records a successful outcome with its duration", () => {
    const record = buildAuditRecord(outcomeEvent());

    expect(record).toMatchObject({
      event: "outcome",
      class: "exec",
      outcome: "succeeded",
      durationMs: 42,
    });
    expect(record).not.toHaveProperty("errorCode");
    expect(record).not.toHaveProperty("args");
  });

  it("records a failed outcome with its error code and a null class when undecided", () => {
    const event = outcomeEvent({
      outcome: "failed",
      operationClass: undefined,
      errorCode: "timeout",
    });

    const record = buildAuditRecord(event);

    expect(record).toMatchObject({ class: null, outcome: "failed", errorCode: "timeout" });
  });

  it("removes a pairing link and a bearer token from the arguments", () => {
    const event = decisionEvent({
      args: {
        kind: "cli",
        positionals: [`paste ${FAKE_LINK} into Orca`],
        flags: { text: `Authorization: Bearer ${FAKE_BEARER}` },
      },
    });

    const line = JSON.stringify(buildAuditRecord(event));

    expect(line).not.toContain(FAKE_CODE);
    expect(line).not.toContain(FAKE_BEARER);
    expect(line).toContain("[redacted]");
  });

  it("removes every value under a credential-named key", () => {
    const event = decisionEvent({ args: { kind: "rpc", params: { apiKey: "fake-key-value" } } });

    expect(JSON.stringify(buildAuditRecord(event))).not.toContain("fake-key-value");
  });

  it("redacts a secret in the client's own name", () => {
    const auth = { scheme: "oauth", clientId: "c", clientName: FAKE_LINK, tier: "full" } as const;

    const record = buildAuditRecord(decisionEvent({ call: { ...CALL, auth } }));

    expect(JSON.stringify(record)).not.toContain(FAKE_CODE);
  });

  it("cuts a long argument after redacting it", () => {
    const prompt = "p".repeat(MAX_AUDIT_STRING_LENGTH * 2);
    const event = decisionEvent({ args: { kind: "cli", positionals: [prompt], flags: {} } });

    const record = buildAuditRecord(event) as { args: { positionals: string[] } };

    expect(record.args.positionals[0]).toMatch(/^p{512}…\[512 more characters\]$/);
  });

  it("passes through the logger's redaction unchanged", () => {
    const record = buildAuditRecord(
      decisionEvent({
        decision: { allowed: true, operationClass: "destructive", confirmedByHuman: true },
      }),
    );
    const line = `${JSON.stringify({ audit: record })}\n`;

    expect(redactLogLine(line)).toBe(line);
  });
});

describe("buildAuditRecord: the strict redactor leaves the record's own fields alone", () => {
  it.each(CLASSIFICATION_TABLE.map((entry) => entry.operation))("for %s", (operation) => {
    const callId = randomUUID();
    const tool = `orca_${operation.replace(/^[a-z]+:/, "").replace(/[ .-]/g, "_")}`;
    const call = { ...CALL, callId, tool, operation: parseOperationAddress(operation) };

    const record = buildAuditRecord(decisionEvent({ call }));

    expect(record).toMatchObject({ callId, tool, operation, target: "build-server" });
  });
});

const STREAM_TARGET = parseTargetName("build-server");

function subscriptionEvent(
  overrides: Partial<AuditSubscriptionEvent> = {},
): AuditSubscriptionEvent {
  return {
    kind: "subscription",
    time: TIME,
    subscriptionId: "sub-1",
    target: STREAM_TARGET,
    operation: parseOperationAddress("rpc:session.tabs.subscribeAll"),
    phase: "opening",
    decision: { allowed: true, operationClass: "read", confirmedByHuman: false },
    ...overrides,
  };
}

describe("buildAuditRecord for the server's own subscriptions", () => {
  it("names the server as the client of an allowed opening", () => {
    const record = buildAuditRecord(subscriptionEvent());

    expect(record).toEqual({
      time: "2026-01-02T03:04:05.006Z",
      event: "subscription",
      subscriptionId: "sub-1",
      client: { id: "better-orca-mcp", scheme: "server" },
      origin: "server",
      target: "build-server",
      operation: "rpc:session.tabs.subscribeAll",
      phase: "opening",
      class: "read",
      decision: "allowed",
    });
  });

  it("records a refusal with its reason, and an unclassified stream's class as null", () => {
    const decision = { allowed: false, reason: "unclassified", message: "No." } as const;

    const record = buildAuditRecord(subscriptionEvent({ phase: "refused", decision }));

    expect(record).toMatchObject({ phase: "refused", class: null, decision: "denied" });
    expect(record.reason).toBe("unclassified");
  });

  it("records how a subscription ended, and the code of a failure", () => {
    const ended = { phase: "ended", decision: undefined, endedBy: "failed" } as const;

    const record = buildAuditRecord(
      subscriptionEvent({ ...ended, errorCode: "target_unreachable" }),
    );

    expect(record).toMatchObject({
      phase: "ended",
      endedBy: "failed",
      errorCode: "target_unreachable",
    });
    expect(record).not.toHaveProperty("decision");
    expect(record).not.toHaveProperty("class");
  });
});

describe("buildAuditRecord for a page read", () => {
  const READ: AuditPageReadEvent = {
    kind: "page_read",
    time: TIME,
    readId: "read-1",
    auth: { scheme: "oauth", clientId: "client-1", tier: "full" },
    tool: "orca_run_page",
    origin: "tool",
    outcome: "returned",
    call: {
      callId: "call-1",
      target: parseTargetName("build-server"),
      operation: parseOperationAddress("cli:worktree list"),
      operationClass: "read",
    },
    pageBytes: 812,
    isLast: false,
  };

  it("records who read which call's page, and how much it showed", () => {
    expect(buildAuditRecord(READ)).toEqual({
      time: "2026-01-02T03:04:05.006Z",
      event: "page_read",
      readId: "read-1",
      client: { id: "client-1", scheme: "oauth" },
      tool: "orca_run_page",
      origin: "tool",
      result: "returned",
      callId: "call-1",
      target: "build-server",
      operation: "cli:worktree list",
      class: "read",
      pageBytes: 812,
      last: false,
    });
  });

  it("records a refusal's reason, and an unclassified call's class as null", () => {
    const { pageBytes: _bytes, isLast: _last, ...refused } = READ;
    const call = { ...READ.call, operationClass: undefined } as AuditPageReadEvent["call"];

    const record = buildAuditRecord({ ...refused, outcome: "denied", reason: "tier", call });

    expect(record).toMatchObject({ result: "denied", reason: "tier", class: null });
    expect(record).not.toHaveProperty("pageBytes");
  });

  it("records an unknown cursor with no call, and nothing the client typed", () => {
    const { call: _call, pageBytes: _bytes, isLast: _last, ...unknown } = READ;

    const record = buildAuditRecord({ ...unknown, outcome: "unknown_cursor" });

    expect(Object.keys(record).sort()).toEqual(
      ["client", "event", "origin", "readId", "result", "time", "tool"].sort(),
    );
  });
});

describe("buildAuditRecord for a read of the journal", () => {
  it("records who read, which targets and streams, and how many events", () => {
    const event: AuditStreamReadEvent = {
      kind: "stream_read",
      time: TIME,
      readId: "read-1",
      auth: { scheme: "bearer", clientId: "client-1", tier: "observe" },
      tool: "orca_events_since",
      origin: "tool",
      reads: [
        { target: STREAM_TARGET, stream: "sessionTabs", eventCount: 3 },
        { target: STREAM_TARGET, stream: "notifications", eventCount: 0 },
      ],
    };

    const record = buildAuditRecord(event);

    expect(record).toEqual({
      time: "2026-01-02T03:04:05.006Z",
      event: "stream_read",
      readId: "read-1",
      client: { id: "client-1", scheme: "bearer" },
      tool: "orca_events_since",
      origin: "tool",
      reads: [
        { target: "build-server", operation: "rpc:session.tabs.subscribeAll", events: 3 },
        { target: "build-server", operation: "rpc:notifications.subscribe", events: 0 },
      ],
    });
  });

  it("keeps what this server wrote when one argument has more rows than the redactor checks", () => {
    const event = decisionEvent({
      args: {
        kind: "cli",
        positionals: ["\n".repeat(ROW_BUDGET)],
        flags: { terminal: "term_fake" },
      },
    });

    const record = buildAuditRecord(event);

    expect(record).toEqual({
      ...ENVELOPE_OF_DECISION,
      args: { kind: "cli", positionals: WITHHELD, flags: { terminal: "term_fake" } },
    });
  });

  it("keeps what this server wrote when one argument is longer than the redactor checks", () => {
    const event = decisionEvent({
      args: {
        kind: "cli",
        positionals: ["ls"],
        flags: { terminal: "term_fake", text: "a".repeat(STRICT_CHARACTER_BUDGET + 1) },
      },
    });

    const record = buildAuditRecord(event);

    expect(record).toEqual({
      ...ENVELOPE_OF_DECISION,
      args: {
        kind: "cli",
        positionals: ["ls"],
        flags: { terminal: "term_fake", text: WITHHELD_TOO_LONG },
      },
    });
  });

  it("keeps the other parameters of a runtime call when one is over the budget", () => {
    const event = decisionEvent({
      args: { kind: "rpc", params: { path: "/path/to/data", content: "\n".repeat(ROW_BUDGET) } },
    });

    const record = buildAuditRecord(event);

    expect(record.args).toEqual({
      kind: "rpc",
      params: { path: "/path/to/data", content: WITHHELD },
    });
  });
});

/** The fields of the default decision event's record that this server writes itself. */
const ENVELOPE_OF_DECISION = {
  time: "2026-01-02T03:04:05.006Z",
  event: "decision",
  callId: "call-1",
  client: { id: "client-1", scheme: "oauth", name: "Test client" },
  tool: "orca_terminal_send",
  origin: "tool",
  target: "build-server",
  operation: "cli:terminal send",
  class: "exec",
  decision: "allowed",
  confirmedByHuman: false,
};
