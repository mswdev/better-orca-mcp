import { describe, expect, it } from "vitest";
import { loadRecordedResult, recordedUuid } from "../../../test-support/agents/recorded-answers.js";
import { buildCliArgs } from "../curated-operation.js";
import { AGENT_READ_OPERATION, AgentReadAnswerSchema, AgentReadEntrySchema } from "./agent-read.js";
import {
  SESSION_SEARCH_OPERATION,
  SessionSearchAnswerSchema,
  SessionSearchHitSchema,
} from "./session-search.js";
import { TERMINAL_SCREEN_OPERATION, TerminalScreenAnswerSchema } from "./terminal-screen.js";

const SESSION_ID = recordedUuid(1);
const ORCA_CURSOR = `ss2.${Buffer.from('{"v":2}').toString("base64url")}`;

describe("the agent read operation", () => {
  it("reads the recorded chat and transcript answers, entries by kind", () => {
    const chat = AgentReadAnswerSchema.parse(loadRecordedResult("agent-read-chat-failed"));
    const transcript = AgentReadAnswerSchema.parse(loadRecordedResult("agent-read-transcript"));

    expect(chat.entries.map((entry) => AgentReadEntrySchema.parse(entry).kind)).toEqual([
      "message",
      "message",
      "error",
    ]);
    expect([transcript.source, transcript.state]).toEqual(["transcript", "done"]);
  });

  it.each(["1", "20", "100"])("takes a limit of %s", (limit) => {
    expect(buildCliArgs(AGENT_READ_OPERATION, { flags: { id: SESSION_ID, limit } }).flags).toEqual({
      id: SESSION_ID,
      limit,
    });
  });

  it.each([
    ["a limit of 0", { id: SESSION_ID, limit: "0" }],
    ["a limit above Orca's maximum", { id: SESSION_ID, limit: "101" }],
    ["a terminal handle as the id", { id: "term_abc" }],
    ["a flag as the id", { id: "--environment=x" }],
    ["a flag it does not take", { id: SESSION_ID, json: true as const }],
  ])("refuses %s", (_label, flags) => {
    expect(() => buildCliArgs(AGENT_READ_OPERATION, { flags })).toThrow();
  });
});

describe("the terminal screen operation", () => {
  it("reads a screen answer, keeping where it came from", () => {
    const answer = TerminalScreenAnswerSchema.parse({
      terminal: {
        handle: "term_a",
        status: "running",
        tail: ["$"],
        truncated: false,
        source: "screen",
      },
    });

    expect(answer.terminal).toEqual({
      status: "running",
      tail: ["$"],
      truncated: false,
      source: "screen",
    });
  });

  it("takes a terminal handle and the screen switch, and nothing else", () => {
    const flags = { terminal: "term_abc-1", screen: true as const };

    expect(buildCliArgs(TERMINAL_SCREEN_OPERATION, { flags }).flags).toEqual(flags);
    expect(() =>
      buildCliArgs(TERMINAL_SCREEN_OPERATION, { flags: { terminal: SESSION_ID } }),
    ).toThrow();
    expect(() =>
      buildCliArgs(TERMINAL_SCREEN_OPERATION, { flags: { terminal: "term_a", lines: "5" } }),
    ).toThrow();
  });
});

describe("the session search operation", () => {
  it("reads the recorded pages and the disabled answer", () => {
    const first = SessionSearchAnswerSchema.parse(loadRecordedResult("search-first-page"));
    const disabled = SessionSearchAnswerSchema.parse(loadRecordedResult("search-disabled"));

    expect(
      first.kind === "results" && first.hits.map((hit) => SessionSearchHitSchema.parse(hit).agent),
    ).toEqual(["claude", "claude"]);
    expect(disabled).toEqual({ kind: "unavailable", reason: "disabled" });
  });

  it("reads an answer kind it does not know as other", () => {
    expect(SessionSearchAnswerSchema.parse({ kind: "summaries", items: [] })).toEqual({
      kind: "other",
    });
  });

  it("takes a one-line query, a limit and a cursor in Orca's shape", () => {
    const flags = { query: "--environment=x two words", limit: "100", cursor: ORCA_CURSOR };

    expect(buildCliArgs(SESSION_SEARCH_OPERATION, { flags }).flags).toEqual(flags);
  });

  it.each(["conversation", "all"])("takes the scope %s", (scope) => {
    const flags = { query: "q", scope };

    expect(buildCliArgs(SESSION_SEARCH_OPERATION, { flags }).flags).toEqual(flags);
  });

  it.each([
    ["a multi-line query", { query: "one\ntwo" }],
    ["an empty query", { query: "" }],
    ["a limit above Orca's maximum", { query: "q", limit: "101" }],
    ["a cursor not in Orca's shape", { query: "q", cursor: "ss2.[redacted]" }],
    ["a scope Orca does not have", { query: "q", scope: "tools" }],
    ["a scope in another case", { query: "q", scope: "Conversation" }],
    ["a scope that holds a scope's name", { query: "q", scope: "conversational" }],
    ["a scope that holds the other scope's name", { query: "q", scope: "small" }],
    ["an empty scope, which Orca reads as its default", { query: "q", scope: "" }],
    ["scope as a bare switch", { query: "q", scope: true as const }],
  ])("refuses %s", (_label, flags) => {
    expect(() => buildCliArgs(SESSION_SEARCH_OPERATION, { flags })).toThrow();
  });
});
