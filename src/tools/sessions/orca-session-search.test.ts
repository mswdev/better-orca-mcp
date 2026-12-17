import { afterEach, describe, expect, it } from "vitest";
import type { CliArgs } from "../../backend/request.js";
import { MAX_SESSION_SEARCH_QUERY_LENGTH } from "../../policy/access/operations/session-search.js";
import type { PolicyCall, PolicyGate } from "../../policy/gate.js";
import { loadRecordedResult, recordedUuid } from "../../test-support/agents/recorded-answers.js";
import {
  denied,
  FakePolicyGate,
  FakeTargetRegistry,
  failed,
  type GateAnswer,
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
  findKeptPiece,
} from "../../test-support/redaction/fake-offers.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { ORCA_SESSION_SEARCH_TOOL, ORCA_SESSION_SEARCH_TOOL_NAME } from "./orca-session-search.js";
import { MAX_SNIPPET_LENGTH, WITHHELD_IDENTIFIER_SNIPPET } from "./search-hits.js";
import { NOT_PAGEABLE_HINT, UNAVAILABLE_HINTS } from "./search-output.js";

const ALPHA_AND_BETA = new FakeTargetRegistry([pairedTarget("alpha"), pairedTarget("beta")]);
const ORCA_CURSOR = `ss2.${Buffer.from(JSON.stringify({ v: 2, offset: 2 })).toString("base64url")}`;
const FIRST_PAGE = loadRecordedResult("search-first-page") as {
  hits: Record<string, unknown>[];
  page: { cursor: string | null; hasMore: boolean };
};
const SECOND_PAGE = loadRecordedResult("search-second-page");
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** The recorded first page, with a cursor in Orca's shape (the recorder redacted its own). */
function firstPage(change: Record<string, unknown> = {}): unknown {
  return { ...FIRST_PAGE, page: { cursor: ORCA_CURSOR, hasMore: true }, ...change };
}

/** A gate answering every search with one answer. */
function searchGate(answer: GateAnswer = (call) => succeeded(call, firstPage())): FakePolicyGate {
  return new FakePolicyGate(answer);
}

/** Calls orca_session_search at observe. */
async function callSearch(gate: PolicyGate, args: Record<string, unknown>) {
  const connection = await connectToolClient({
    tools: [ORCA_SESSION_SEARCH_TOOL],
    gate,
    targets: ALPHA_AND_BETA,
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({
    name: ORCA_SESSION_SEARCH_TOOL_NAME,
    arguments: { target: "alpha", query: "probe", ...args },
  });
}

/** The structured output of a result. */
function outputOf(result: { structuredContent?: unknown }) {
  return result.structuredContent as Record<string, unknown> & {
    hits: Record<string, unknown>[];
    nextCursor?: string;
  };
}

/** Each call's flags. */
function flagsOf(calls: readonly PolicyCall[]): object[] {
  return calls.map((call) => (call.args as CliArgs).flags);
}

/** A cursor in Orca's shape for the page that ends after `offset` hits, padded to a length. */
function cursorAt(offset: number, padding = 0): string {
  const body = JSON.stringify({ v: 2, o: offset, pad: "p".repeat(padding) });
  return `ss2.${Buffer.from(body).toString("base64url")}`;
}

/**
 * A gate answering like Orca over `total` long hits: each call returns up to its limit, and a
 * cursor to the next hit when there are more.
 */
function longHitsGate(total: number, cursorPadding: (limit: number) => number = () => 0) {
  const [hit] = FIRST_PAGE.hits;
  return searchGate((call) => {
    const limit = Number((call.args as CliArgs).flags.limit);
    const count = Math.min(limit, total);
    const hits = Array.from({ length: count }, (_unused, index) => ({
      ...hit,
      title: `hit ${index}`,
      evidence: { snippet: "s".repeat(MAX_SNIPPET_LENGTH), role: "user", timestamp: null },
    }));
    const hasMore = count < total;
    const cursor = hasMore ? cursorAt(count, cursorPadding(limit)) : null;
    return succeeded(call, { kind: "results", hits, page: { cursor, hasMore } });
  });
}

/** Calls the tool with an output limit. */
async function callWithin(gate: PolicyGate, limitBytes: number, args: Record<string, unknown>) {
  const connection = await connectToolClient({
    tools: [ORCA_SESSION_SEARCH_TOOL],
    gate,
    targets: ALPHA_AND_BETA,
    variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limitBytes) },
    tier: "observe",
  });
  opened.push(connection);
  return connection.client.callTool({
    name: ORCA_SESSION_SEARCH_TOOL_NAME,
    arguments: { target: "alpha", query: "probe", ...args },
  });
}

describe("orca_session_search within the output limit", () => {
  const LIMIT_BYTES = 8192;

  it("asks again for as many hits as fit, and gives out Orca's cursor for that smaller page", async () => {
    const gate = longHitsGate(20);

    const result = await callWithin(gate, LIMIT_BYTES, { limit: 20 });

    const output = outputOf(result);
    const limits = gate.calls.map((call) => Number((call.args as CliArgs).flags.limit));
    expect(result.isError).toBeFalsy();
    expect(resultBytes(toolResult(output))).toBeLessThanOrEqual(LIMIT_BYTES);
    expect(limits).toEqual([20, output.hits.length]);
    expect(output.hits.length).toBeGreaterThan(0);
    expect(String(output.nextCursor)).toContain(cursorAt(output.hits.length));
    expect(output.hasMore).toBe(true);
  });

  it("asks again when even the last page does not fit, so the rest can still be paged to", async () => {
    const gate = longHitsGate(10);

    const output = outputOf(await callWithin(gate, LIMIT_BYTES, { limit: 10 }));

    expect(gate.calls).toHaveLength(2);
    expect(output.nextCursor).toBeDefined();
  });

  it("returns the hits that fit without a cursor, and says so, when the cursor alone is too large", async () => {
    const gate = longHitsGate(30, () => LIMIT_BYTES);

    const output = outputOf(await callWithin(gate, LIMIT_BYTES, { limit: 20 }));

    expect(gate.calls).toHaveLength(1);
    expect(output).toMatchObject({ hasMore: true, hint: NOT_PAGEABLE_HINT });
    expect(output.nextCursor).toBeUndefined();
    expect(resultBytes(toolResult(output))).toBeLessThanOrEqual(LIMIT_BYTES);
  });

  it("falls back the same way when the smaller page's cursor has grown past the limit", async () => {
    const gate = longHitsGate(30, (limit) => (limit === 20 ? 0 : LIMIT_BYTES));

    const output = outputOf(await callWithin(gate, LIMIT_BYTES, { limit: 20 }));

    expect(gate.calls).toHaveLength(2);
    expect(output).toMatchObject({ hasMore: true, hint: NOT_PAGEABLE_HINT });
    expect(output.nextCursor).toBeUndefined();
  });
});

describe("orca_session_search", () => {
  it("returns the hits, typed, with session text under untrusted", async () => {
    const result = await callSearch(searchGate(), {});

    const output = outputOf(result);
    expect(output.available).toBe(true);
    expect(output.hits[0]).toEqual({
      agentType: "claude",
      updatedAt: expect.any(String),
      messageCount: 2,
      score: expect.any(Number),
      sourcePresence: "present",
      matchRole: "user",
      matchAt: expect.any(String),
      untrusted: {
        sessionId: recordedUuid(2),
        title: "<search-token> prompt 2",
        directory: expect.stringContaining("search-"),
        branch: null,
        snippet: "[[<search-token>]] prompt 2",
      },
    });
  });

  it("asks Orca with the query as one flag value, the scope conversation, and the limit", async () => {
    const gate = searchGate();

    await callSearch(gate, { query: "--environment=other words", limit: 2 });

    expect(gate.calls.map((call) => [call.target.name, call.operation.name])).toEqual([
      ["alpha", "search"],
    ]);
    expect(flagsOf(gate.calls)).toEqual([
      { query: "--environment=other words", scope: "conversation", limit: "2" },
    ]);
  });

  it("passes Orca's cursor back unchanged, on the target that gave it", async () => {
    let answer: unknown = firstPage();
    const gate = searchGate((call) => succeeded(call, answer));
    const first = outputOf(await callSearch(gate, { limit: 2 }));
    answer = SECOND_PAGE;

    const second = outputOf(await callSearch(gate, { limit: 2, cursor: first.nextCursor }));

    expect(flagsOf(gate.calls)[1]).toEqual({
      query: "probe",
      scope: "conversation",
      limit: "2",
      cursor: ORCA_CURSOR,
    });
    expect(second.hits).toHaveLength(1);
    expect(second.nextCursor).toBeUndefined();
  });

  it("refuses a cursor from another target or query before calling Orca", async () => {
    const gate = searchGate();
    const { nextCursor } = outputOf(await callSearch(gate, {}));

    const otherTarget = await callSearch(gate, { target: "beta", cursor: nextCursor });
    const otherQuery = await callSearch(gate, { query: "other", cursor: nextCursor });
    const foreign = await callSearch(gate, { cursor: ORCA_CURSOR });

    for (const result of [otherTarget, otherQuery, foreign]) {
      expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    }
    expect(gate.calls).toHaveLength(1);
  });

  it("maps Orca's refusal of a cursor to invalid_arguments", async () => {
    const gate = searchGate(() =>
      failed("invalid_arguments", {
        orcaMessage: "The host did not recognise that --cursor value.",
      }),
    );

    const result = await callSearch(gate, {});

    expect(errorOf(result)).toMatchObject({
      code: "invalid_arguments",
      target: "alpha",
      untrusted: { message: "The host did not recognise that --cursor value." },
    });
  });

  it("refuses a cursor the index no longer knows, saying to search again", async () => {
    const gate = searchGate((call) => succeeded(call, { kind: "stale-cursor" }));

    const result = await callSearch(gate, {});

    expect(errorOf(result)).toMatchObject({
      code: "invalid_arguments",
      message: expect.stringMatching(/search again without it/),
    });
  });

  it("answers turned-off search as a result, with the reason and how to turn it on", async () => {
    const disabled = loadRecordedResult("search-disabled");
    const gate = searchGate((call) => succeeded(call, disabled));

    const result = await callSearch(gate, {});

    expect(result.isError).toBeFalsy();
    expect(outputOf(result)).toEqual({
      target: "alpha",
      available: false,
      reason: "disabled",
      hint: UNAVAILABLE_HINTS.get("disabled"),
      hits: [],
    });
    expect(UNAVAILABLE_HINTS.get("disabled")).toMatch(/Settings > Agent Session Search/);
  });

  it.each([
    ["not-ready", "not-ready"],
    ["a reason a newer Orca adds", "sleeping"],
  ])("answers %s as unavailable with a hint", async (_label, reason) => {
    const gate = searchGate((call) => succeeded(call, { kind: "unavailable", reason }));

    const output = outputOf(await callSearch(gate, {}));

    expect(output).toMatchObject({ available: false, hint: expect.any(String) });
    expect(output.reason).toBe(reason === "sleeping" ? "unknown" : reason);
  });

  it("reports an answer kind it does not know as unexpected_answer", async () => {
    const gate = searchGate((call) => succeeded(call, { kind: "summaries" }));

    const result = await callSearch(gate, {});

    expect(errorOf(result)).toMatchObject({ code: "unexpected_answer" });
  });

  it("says more hits match, with a hint, when Orca's cursor is not in its own shape", async () => {
    const page = firstPage({ page: { cursor: "--limit=1", hasMore: true } });
    const gate = searchGate((call) => succeeded(call, page));

    const output = outputOf(await callSearch(gate, {}));

    expect(output).toMatchObject({ hasMore: true, hint: NOT_PAGEABLE_HINT });
    expect(output.nextCursor).toBeUndefined();
  });

  it("removes a pairing code from a snippet that starts or ends inside it", async () => {
    const [hit] = FIRST_PAGE.hits;
    const code = fakePairingCode(FAKE_OFFERS[1]);
    const snippets = [
      `…${code.slice(37, 237)} [[probe]] here…`,
      `…before [[probe]] code=${code.slice(0, 90)}…`,
      `…${code.slice(101, 113)}…`,
      `…[[probe]]: ${code.slice(code.length - 40)}`,
    ];
    const hits = snippets.map((snippet) => ({
      ...hit,
      evidence: { snippet, role: "assistant", timestamp: null },
    }));
    const gate = searchGate((call) => succeeded(call, firstPage({ hits })));

    const result = await callSearch(gate, {});

    const shown = outputOf(result).hits as { untrusted: { snippet?: string } }[];
    const kept = shown.map((item) => String(item.untrusted.snippet));
    expect(kept).toHaveLength(snippets.length);
    expect(kept.every((snippet) => snippet.includes("[redacted]"))).toBe(true);
    expect(findKeptPiece([JSON.stringify(result)], code)).toBeUndefined();
  });

  it("withholds a snippet in the identifier index's form only when it asked Orca for scope all", async () => {
    const [hit] = FIRST_PAGE.hits;
    const snippet = "status [[probe]] 85d8985d9e089ba779efb3aa83b7364a32e1edf2";
    const hits = [{ ...hit, evidence: { snippet, role: "user", timestamp: null } }];
    const gate = searchGate((call) => succeeded(call, firstPage({ hits })));

    const atAll = outputOf(await callSearch(gate, { scope: "all" }));
    const atDefault = outputOf(await callSearch(gate, {}));

    expect(flagsOf(gate.calls).map((flags) => (flags as { scope: string }).scope)).toEqual([
      "all",
      "conversation",
    ]);
    expect(atAll.hits[0]).toMatchObject({ untrusted: { snippet: WITHHELD_IDENTIFIER_SNIPPET } });
    expect(atDefault.hits[0]).toMatchObject({ untrusted: { snippet } });
  });

  it("counts hits it cannot read, bounds snippets, and drops a session id that is not an id", async () => {
    const [hit] = FIRST_PAGE.hits;
    const hits = [
      {
        ...hit,
        sessionId: "see orca://pair?code=abc",
        evidence: {
          snippet: "s".repeat(MAX_SNIPPET_LENGTH * 2),
          role: "assistant",
          timestamp: null,
        },
      },
      { ...hit, evidence: null, cwd: null, updatedAt: null, branch: "main" },
      { title: "no shape" },
    ];
    const gate = searchGate((call) => succeeded(call, firstPage({ hits })));

    const output = outputOf(await callSearch(gate, {}));

    const [first, second] = output.hits as { untrusted: Record<string, unknown> }[];
    expect(output.unreadableHitCount).toBe(1);
    expect(first?.untrusted.sessionId).toBeUndefined();
    expect(String(first?.untrusted.snippet)).toHaveLength(MAX_SNIPPET_LENGTH);
    expect(first).toMatchObject({ matchRole: "assistant", matchAt: null });
    expect(second).not.toHaveProperty("matchRole");
    expect(second?.untrusted).toEqual({
      sessionId: recordedUuid(2),
      title: "<search-token> prompt 2",
      directory: null,
      branch: "main",
    });
  });

  it("refuses a missing target, a multi-line query and an over-long one", async () => {
    const gate = searchGate();
    const connection = await connectToolClient({
      tools: [ORCA_SESSION_SEARCH_TOOL],
      gate,
      targets: ALPHA_AND_BETA,
      tier: "observe",
    });
    opened.push(connection);

    const results = await Promise.all([
      connection.client.callTool({
        name: ORCA_SESSION_SEARCH_TOOL_NAME,
        arguments: { query: "x" },
      }),
      callSearch(gate, { query: "one\ntwo" }),
      callSearch(gate, { query: "one\u2028two" }),
      callSearch(gate, { query: "one\u2029two" }),
      callSearch(gate, { query: "q".repeat(MAX_SESSION_SEARCH_QUERY_LENGTH + 1) }),
    ]);

    for (const result of results) {
      expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    }
    expect(gate.calls).toEqual([]);
  });

  it("returns policy_denied, and unknown_target for a target it does not know", async () => {
    const refused = await callSearch(
      searchGate(() => denied("tier", "No.")),
      {},
    );
    const unknown = await callSearch(searchGate(), { target: "nobody" });

    expect(errorOf(refused)).toMatchObject({ code: "policy_denied" });
    expect(errorOf(unknown)).toMatchObject({ code: "unknown_target" });
  });
});

describe("orca_session_search, cut on receipt", () => {
  /** A gate whose Orca answers every search with `count` hits, whatever the limit asked. */
  function overAnsweringGate(count: number, page: { cursor: string | null; hasMore: boolean }) {
    const [hit] = FIRST_PAGE.hits;
    const hits = Array.from({ length: count }, (_unused, index) => ({
      ...hit,
      title: `hit ${index}`,
    }));
    hits[25] = { broken: true } as unknown as (typeof hits)[number];
    return searchGate((call) => succeeded(call, { kind: "results", hits, page }));
  }

  it.each([
    ["says it has no more", { cursor: null, hasMore: false }],
    ["gives a cursor", { cursor: ORCA_CURSOR, hasMore: true }],
  ])(
    "reads only the hits asked for when Orca sends more and %s, and says more match",
    async (_name, page) => {
      const gate = overAnsweringGate(150, page);

      const output = outputOf(await callSearch(gate, { limit: 20 }));

      expect(output.hits.map((hit) => (hit.untrusted as { title: string }).title)).toEqual(
        Array.from({ length: 20 }, (_unused, index) => `hit ${index}`),
      );
      expect(output).toMatchObject({ hasMore: true, hint: NOT_PAGEABLE_HINT });
      expect(output.nextCursor).toBeUndefined();
      expect(output).not.toHaveProperty("unreadableHitCount");
    },
  );
});
