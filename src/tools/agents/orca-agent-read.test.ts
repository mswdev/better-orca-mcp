import { afterEach, describe, expect, it } from "vitest";
import type { CliArgs } from "../../backend/request.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import type { PolicyCall, PolicyGate } from "../../policy/gate.js";
import {
  loadRecordedResult,
  recordedAgentRows,
  recordedUuid,
} from "../../test-support/agents/recorded-answers.js";
import {
  agentGate,
  matchingPsRow,
  RECORDED_TERMINAL_ROW,
} from "../../test-support/gate/agent-gate.js";
import {
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  connectToolClient,
  errorOf,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  wrapRows,
  wrapWithShortLastPiece,
} from "../../test-support/redaction/fake-offers.js";
import { FAKE_QR_UTF8_ROWS } from "../../test-support/redaction/fake-qr.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { MAX_ENTRY_TEXT_LENGTH, MAX_SCREEN_LINES } from "./agent-read-content.js";
import {
  chooseMode,
  fitOutput,
  ORCA_AGENT_READ_TOOL,
  ORCA_AGENT_READ_TOOL_NAME,
} from "./orca-agent-read.js";

const ALPHA = new FakeTargetRegistry([pairedTarget("alpha")]);
const CHATS = recordedAgentRows("agent-list-chat-failed");
const FAILED_CHAT = CHATS[0] as Record<string, unknown>;
const CHAT_REFERENCE = `s.${String(FAILED_CHAT.orcaSessionId)}`;
// The recordings number their ids from one: give the terminal agent its own session id, so it
// does not share the failed chat's.
const TERMINAL_SESSION_ID = recordedUuid(90);
const TERMINAL_ROW = { ...RECORDED_TERMINAL_ROW, orcaSessionId: TERMINAL_SESSION_ID };
const TERMINAL_REFERENCE = `s.${TERMINAL_SESSION_ID}`;
const TERMINAL_HANDLE = `term_${recordedUuid(8)}`;
const UNNAMED_TERMINAL = {
  agents: [{ ...RECORDED_TERMINAL_ROW, orcaSessionId: null }],
  psAgents: [matchingPsRow({ orcaSessionId: null })],
};
/** A credential-shaped value the redactor removes: a fake JSON Web Token. */
const FAKE_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJlLW5vdC1yZWFs";
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** A gate whose alpha lists the recorded chats and terminal agent. */
function chatsAndTerminalGate(overrides: Parameters<typeof agentGate>[0] = {}) {
  return agentGate({
    alpha: {
      agents: [...CHATS, TERMINAL_ROW],
      psAgents: [matchingPsRow({ orcaSessionId: TERMINAL_SESSION_ID })],
    },
    ...overrides,
  });
}

/** Calls orca_agent_read at observe. */
async function callRead(
  gate: PolicyGate,
  args: Record<string, unknown>,
  variables: Record<string, string> = {},
) {
  const connection = await connectToolClient({
    tools: [ORCA_AGENT_READ_TOOL],
    gate,
    targets: ALPHA,
    variables,
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({
    name: ORCA_AGENT_READ_TOOL_NAME,
    arguments: { target: "alpha", ...args },
  });
}

/** The structured output of a result. */
function outputOf(result: { structuredContent?: unknown }) {
  return result.structuredContent as Record<string, unknown> & {
    conversation?: { entries: Record<string, unknown>[]; olderEntriesNotShown?: number };
    screen?: { untrusted: { lines: string[] }; topLinesNotShown?: number; available: boolean };
  };
}

/** Each call's command and flags. */
function commandsOf(calls: readonly PolicyCall[]): [string, object][] {
  return calls.map((call) => [call.operation.name, (call.args as CliArgs).flags]);
}

describe("orca_agent_read", () => {
  it("reads a chat's conversation by default, newest last, marking the failed turn's error", async () => {
    const gate = chatsAndTerminalGate();

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    expect(outputOf(result)).toEqual({
      target: "alpha",
      agent: CHAT_REFERENCE,
      kind: "chat",
      state: "done",
      mode: "conversation",
      modeReason: "default",
      conversation: {
        source: "chat",
        limited: false,
        entries: [
          { kind: "message", role: "user", untrusted: { text: "please stub:fail" } },
          {
            kind: "message",
            role: "assistant",
            untrusted: { text: "Stub turn failed on purpose." },
          },
          { kind: "error", failedTurn: true, untrusted: { text: "Stub turn failed on purpose." } },
        ],
      },
    });
  });

  it("marks the error a cut-short turn ended with, as recorded from Orca", async () => {
    const aborted = loadRecordedResult("agent-read-chat-aborted");
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, aborted) } },
    });

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    expect(outputOf(result).conversation).toMatchObject({
      limited: false,
      entries: [
        { kind: "message", role: "user" },
        { kind: "message", role: "assistant" },
        { kind: "error", failedTurn: true, untrusted: { text: "Stub run aborted on purpose." } },
      ],
    });
    expect(outputOf(result).conversation).not.toHaveProperty("unreadableEntryCount");
  });

  it("resolves with two calls, then reads by the agent's own id with the caller's limit", async () => {
    const gate = chatsAndTerminalGate();

    await callRead(gate, { agent: CHAT_REFERENCE, limit: 100 });

    expect(commandsOf(gate.calls)).toEqual([
      ["agent list", {}],
      ["worktree ps", { limit: "1000" }],
      ["agent read", { id: String(FAILED_CHAT.orcaSessionId), limit: "100" }],
    ]);
  });

  it("refuses a limit above Orca's maximum before calling Orca", async () => {
    const gate = chatsAndTerminalGate();

    const result = await callRead(gate, { agent: CHAT_REFERENCE, limit: 101 });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect(gate.calls).toEqual([]);
  });

  it("reads a terminal agent's screen on request, by its own terminal handle", async () => {
    const gate = chatsAndTerminalGate();

    const result = await callRead(gate, { agent: TERMINAL_REFERENCE, mode: "screen" });

    expect(outputOf(result)).toMatchObject({
      kind: "terminal",
      mode: "screen",
      modeReason: "requested",
      screen: {
        available: true,
        terminalStatus: "running",
        untrusted: { lines: ["$ stub", "ready"] },
      },
    });
    expect(commandsOf(gate.calls).at(-1)).toEqual([
      "terminal read",
      { terminal: TERMINAL_HANDLE, screen: true },
    ]);
  });

  it("reads the screen of a terminal agent that has no conversation yet, and says why", async () => {
    const gate = agentGate({ alpha: UNNAMED_TERMINAL });

    const result = await callRead(gate, { agent: `t.${TERMINAL_HANDLE}` });

    expect(outputOf(result)).toMatchObject({ mode: "screen", modeReason: "no_conversation_yet" });
  });

  it("says when Orca could not render the screen", async () => {
    const screen = {
      terminal: { status: "exited", tail: [], truncated: false, source: "screen-unavailable" },
    };
    const gate = chatsAndTerminalGate({
      alpha: {
        agents: [TERMINAL_ROW],
        psAgents: [matchingPsRow({ orcaSessionId: TERMINAL_SESSION_ID })],
        overrides: { "terminal read": (call) => succeeded(call, screen) },
      },
    });

    const result = await callRead(gate, { agent: TERMINAL_REFERENCE, mode: "screen" });

    expect(outputOf(result).screen).toEqual({
      available: false,
      terminalStatus: "exited",
      untrusted: { lines: [] },
    });
  });

  describe("a pairing link on the screen", () => {
    const fake = FAKE_OFFERS[1];
    const code = fakePairingCode(fake);
    const { rows, lastPiece } = wrapWithShortLastPiece(fake, "done");

    /** Reads the screen when Orca's answer holds these rows. */
    async function readScreenOf(tail: readonly string[]) {
      const screen = { terminal: { status: "running", tail, truncated: false, source: "screen" } };
      const gate = chatsAndTerminalGate({
        alpha: {
          agents: [TERMINAL_ROW],
          psAgents: [matchingPsRow({ orcaSessionId: TERMINAL_SESSION_ID })],
          overrides: { "terminal read": (call) => succeeded(call, screen) },
        },
      });
      return callRead(gate, { agent: TERMINAL_REFERENCE, mode: "screen" });
    }

    it.each([
      ["wrapped over several rows", rows],
      ["without its first row", rows.slice(1)],
      ["beside its QR code", [...rows, ...FAKE_QR_UTF8_ROWS]],
    ])("leaves no piece of the code in the result when %s", async (_name, tail) => {
      const result = await readScreenOf(tail);

      const lines = outputOf(result).screen?.untrusted.lines ?? [];
      expect(lines.length).toBeGreaterThan(0);
      expect(findKeptPiece(lines, code)).toBeUndefined();
      expect(findKeptPiece([JSON.stringify(result)], code)).toBeUndefined();
      expect(lines.filter((line) => /[▀▄█]/.test(line))).toEqual([]);
    });

    it("removes the last few characters of the code, which only the row before shows to be code", async () => {
      const result = await readScreenOf(rows);

      const lines = outputOf(result).screen?.untrusted.lines ?? [];
      expect(lastPiece.length).toBeLessThan(12);
      expect(lines.at(-1)).toBe("[redacted] done");
    });
  });

  it("leaves no piece of a pairing link wrapped inside a conversation entry", async () => {
    const fake = FAKE_OFFERS[0];
    const text = wrapRows(`paired with ${fakePairingLink(fake)}`, 37).join("\n");
    const answer = {
      orcaSessionId: FAILED_CHAT.orcaSessionId,
      kind: "terminal",
      source: "transcript",
      limited: false,
      entries: [{ kind: "message", role: "assistant", text }],
    };
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, answer) } },
    });

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    expect(outputOf(result).conversation?.entries).toHaveLength(1);
    expect(findKeptPiece([JSON.stringify(result)], fakePairingCode(fake))).toBeUndefined();
  });

  it("reads a message of several lines with its line feeds, as escaped line feeds in the text copy", async () => {
    const body = "Plan:\n1. read the diff\n2. run the tests\n\n```sh\nnpm test\n```";
    const answer = {
      orcaSessionId: FAILED_CHAT.orcaSessionId,
      kind: "chat",
      source: "chat",
      limited: false,
      entries: [
        { kind: "message", role: "assistant", text: body },
        { kind: "message", role: "assistant", text: `export TOKEN\n${FAKE_JWT}\necho done` },
      ],
    };
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, answer) } },
    });

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    const [plain, secret] = (outputOf(result).conversation?.entries ?? []).map(
      (entry) => (entry.untrusted as { text: string }).text,
    );
    expect(plain).toBe(body);
    expect(secret).not.toContain(FAKE_JWT);
    // The lines stay; a removal that reaches a row's edge also takes the word across the break.
    expect(secret?.split("\n")).toEqual(["export [redacted]", "[redacted]", "[redacted] done"]);
    const [copy] = result.content as { type: string; text: string }[];
    expect(copy?.text).not.toMatch(/[\n\r]/);
    expect(JSON.parse(copy?.text ?? "")).toEqual(result.structuredContent);
  });

  it("refuses a screen read of a chat, and a conversation read of an unnamed terminal agent", async () => {
    const screen = await callRead(chatsAndTerminalGate(), {
      agent: CHAT_REFERENCE,
      mode: "screen",
    });
    const conversation = await callRead(agentGate({ alpha: UNNAMED_TERMINAL }), {
      agent: `t.${TERMINAL_HANDLE}`,
      mode: "conversation",
    });

    expect(errorOf(screen)).toMatchObject({
      code: "invalid_arguments",
      message: expect.stringMatching(/no live terminal/),
    });
    expect(errorOf(conversation)).toMatchObject({
      code: "invalid_arguments",
      message: expect.stringMatching(/try mode `screen`/),
    });
  });

  it("answers agent_not_found for an agent the target does not list, and invalid_arguments for a bad reference", async () => {
    const missing = await callRead(chatsAndTerminalGate(), { agent: `s.${recordedUuid(99)}` });
    const malformed = await callRead(chatsAndTerminalGate(), { agent: "--id=x" });

    expect(errorOf(missing)).toMatchObject({ code: "agent_not_found", target: "alpha" });
    expect(errorOf(malformed)).toMatchObject({ code: "invalid_arguments" });
  });

  it("reports the read's own failure as the tool's error", async () => {
    const gate = chatsAndTerminalGate({
      alpha: {
        agents: CHATS,
        overrides: { "agent read": () => failed("orca_error", { orcaCode: "agent_unknown" }) },
      },
    });

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    expect(errorOf(result)).toMatchObject({ code: "orca_error", target: "alpha" });
  });

  it("reads every entry kind, keeping agent text under untrusted and bounded", async () => {
    const answer = {
      orcaSessionId: FAILED_CHAT.orcaSessionId,
      kind: "chat",
      source: "chat",
      state: "working",
      limited: true,
      entries: [
        {
          kind: "message",
          role: "assistant",
          text: "x".repeat(MAX_ENTRY_TEXT_LENGTH + 1),
          tools: [{ name: "Bash" }],
        },
        { kind: "message", role: "assistant", text: "no tools", tools: [] },
        { kind: "tool", name: "Read", state: "done" },
        { kind: "tool", name: "Edit", shortened: true },
        { kind: "approval", text: "Run it?", pending: true },
        { kind: "question", text: "Which one?", pending: false },
        { kind: "unknown-kind" },
      ],
    };
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, answer) } },
    });

    const result = await callRead(gate, { agent: CHAT_REFERENCE });

    const conversation = outputOf(result).conversation as Record<string, unknown> & {
      entries: Record<string, unknown>[];
    };
    expect(conversation).toMatchObject({
      turnState: "working",
      limited: true,
      unreadableEntryCount: 1,
    });
    expect(conversation.entries.map(({ untrusted: _untrusted, ...entry }) => entry)).toEqual([
      { kind: "message", role: "assistant", shortened: true },
      { kind: "message", role: "assistant" },
      { kind: "tool", toolState: "done" },
      { kind: "tool", shortened: true },
      { kind: "approval", pending: true },
      { kind: "question", pending: false },
    ]);
    const first = conversation.entries[0]?.untrusted as { text: string; toolNames: string[] };
    expect(first.text).toHaveLength(MAX_ENTRY_TEXT_LENGTH);
    expect(first.toolNames).toEqual(["Bash"]);
    expect(conversation.entries[2]?.untrusted).toEqual({ toolNames: ["Read"] });
  });

  it("leaves out the oldest entries to fit the output limit, and says how many", async () => {
    const entries = Array.from({ length: 30 }, (_unused, index) => ({
      kind: "message",
      role: "user",
      text: `${index} ${"z".repeat(200)}`,
    }));
    const answer = {
      orcaSessionId: FAILED_CHAT.orcaSessionId,
      kind: "chat",
      source: "chat",
      limited: false,
      entries,
    };
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, answer) } },
    });

    const result = await callRead(
      gate,
      { agent: CHAT_REFERENCE },
      { ORCA_MCP_OUTPUT_LIMIT_BYTES: "2048" },
    );

    const conversation = outputOf(result).conversation;
    expect(result.isError).toBeFalsy();
    expect((conversation?.entries.length ?? 0) + (conversation?.olderEntriesNotShown ?? 0)).toBe(
      30,
    );
    expect(conversation?.olderEntriesNotShown).toBeGreaterThan(0);
    const newest = conversation?.entries.at(-1)?.untrusted as { text: string } | undefined;
    expect(newest?.text).toMatch(/^29 /);
  });

  it("answers unknown target for a target it does not know", async () => {
    const result = await callRead(chatsAndTerminalGate(), {
      target: "nobody",
      agent: CHAT_REFERENCE,
    });

    expect(errorOf(result)).toMatchObject({ code: "unknown_target" });
  });
});

describe("chooseMode", () => {
  /** A resolved agent with these selectors. */
  function resolved(selectors: ResolvedAgent["selectors"]): ResolvedAgent {
    return { agent: {} as ResolvedAgent["agent"], selectors };
  }

  it.each([
    [
      { orcaSessionId: "id", terminalHandle: "term_a" },
      undefined,
      { mode: "conversation", modeReason: "default", orcaSessionId: "id" },
    ],
    [
      { orcaSessionId: "id" },
      "conversation",
      { mode: "conversation", modeReason: "requested", orcaSessionId: "id" },
    ],
    [
      { orcaSessionId: "id", terminalHandle: "term_a" },
      "screen",
      { mode: "screen", modeReason: "requested", terminalHandle: "term_a" },
    ],
    [
      { terminalHandle: "term_a" },
      undefined,
      { mode: "screen", modeReason: "no_conversation_yet", terminalHandle: "term_a" },
    ],
  ] as const)("chooses for %j asked %s", (selectors, requested, choice) => {
    expect(chooseMode(resolved(selectors), requested)).toEqual(choice);
  });

  it("refuses an agent with neither selector", () => {
    expect(() => chooseMode(resolved({}), undefined)).toThrow(/none to read/);
  });
});

describe("fitOutput", () => {
  const head = {
    target: "alpha",
    agent: "s.x",
    kind: "terminal" as const,
    state: "done" as const,
    mode: "screen" as const,
    modeReason: "requested" as const,
  };

  it("leaves out top screen lines to fit, counting them", () => {
    const lines = Array.from({ length: 50 }, (_unused, index) => `${index} ${"w".repeat(80)}`);
    const screen = { available: true, terminalStatus: "running", untrusted: { lines } };

    const fitted = fitOutput(head, { screen }, 1024);

    expect(resultBytes(toolResult(fitted))).toBeLessThanOrEqual(1024);
    expect(
      (fitted.screen?.untrusted.lines.length ?? 0) + (fitted.screen?.topLinesNotShown ?? 0),
    ).toBe(50);
    expect(fitted.screen?.untrusted.lines.at(-1)).toMatch(/^49 /);
  });

  it("stops when nothing is left to leave out", () => {
    const screen = { available: true, terminalStatus: "running", untrusted: { lines: ["a"] } };
    const conversation = { source: "chat", limited: false, entries: [] };

    expect(fitOutput(head, { screen }, 1).screen).toMatchObject({
      topLinesNotShown: 1,
      untrusted: { lines: [] },
    });
    expect(fitOutput(head, { conversation }, 1).conversation).toEqual(conversation);
  });
});

describe("orca_agent_read, cut on receipt", () => {
  /** Reads the screen when Orca's answer holds these lines. */
  async function readScreenOf(tail: readonly string[]) {
    const screen = { terminal: { status: "running", tail, truncated: false, source: "screen" } };
    const gate = chatsAndTerminalGate({
      alpha: {
        agents: [TERMINAL_ROW],
        psAgents: [matchingPsRow({ orcaSessionId: TERMINAL_SESSION_ID })],
        overrides: { "terminal read": (call) => succeeded(call, screen) },
      },
    });
    return outputOf(await callRead(gate, { agent: TERMINAL_REFERENCE, mode: "screen" }));
  }

  /** Lines numbered from the top, each this much longer than its number. */
  function numbered(count: number, padding = 0): string[] {
    return Array.from({ length: count }, (_unused, index) => `${index}${"w".repeat(padding)}`);
  }

  it("keeps the bottom 2,000 lines of a screen with more, counting the rest as top lines not shown", async () => {
    const output = await readScreenOf(numbered(MAX_SCREEN_LINES + 500));

    expect(output.screen?.untrusted.lines).toHaveLength(MAX_SCREEN_LINES);
    expect(output.screen?.untrusted.lines[0]).toBe("500");
    expect(output.screen?.untrusted.lines.at(-1)).toBe(String(MAX_SCREEN_LINES + 499));
    expect(output.screen?.topLinesNotShown).toBe(500);
  });

  it("fits a screen of 50,000 lines, newest last, counting every line left out", async () => {
    const output = await readScreenOf(numbered(50_000, 95));

    const lines = output.screen?.untrusted.lines ?? [];
    expect(lines.at(-1)).toMatch(/^49999w/);
    expect(lines.length + (output.screen?.topLinesNotShown ?? 0)).toBe(50_000);
    expect(resultBytes(toolResult(output))).toBeLessThanOrEqual(64 * 1024);
  });

  it("leaves no piece of a pairing link the cut goes through", async () => {
    const fake = FAKE_OFFERS[1];
    const { rows } = wrapWithShortLastPiece(fake, "done");
    const below = MAX_SCREEN_LINES - rows.length + 1;

    const output = await readScreenOf([...rows, ...numbered(below)]);

    const lines = output.screen?.untrusted.lines ?? [];
    expect(lines).toHaveLength(MAX_SCREEN_LINES);
    expect(findKeptPiece(lines, fakePairingCode(fake))).toBeUndefined();
  });

  it("keeps the newest entries asked for when Orca sends more, without reading the rest", async () => {
    const entries = [
      { kind: "unknown-kind" },
      ...Array.from({ length: 29 }, (_unused, index) => ({
        kind: "message",
        role: "user",
        text: `${index + 1}`,
      })),
    ];
    const answer = {
      orcaSessionId: FAILED_CHAT.orcaSessionId,
      kind: "chat",
      source: "chat",
      limited: false,
      entries,
    };
    const gate = chatsAndTerminalGate({
      alpha: { agents: CHATS, overrides: { "agent read": (call) => succeeded(call, answer) } },
    });

    const output = outputOf(await callRead(gate, { agent: CHAT_REFERENCE, limit: 5 }));

    const conversation = output.conversation as Record<string, unknown> & {
      entries: { untrusted: { text?: string } }[];
    };
    expect(conversation.entries.map((entry) => entry.untrusted.text)).toEqual([
      "25",
      "26",
      "27",
      "28",
      "29",
    ]);
    expect(conversation.olderEntriesNotShown).toBe(25);
    expect(conversation).not.toHaveProperty("unreadableEntryCount");
  });
});
