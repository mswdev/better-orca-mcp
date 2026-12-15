/**
 * Container integration test for session search's scope, against the real Orca server: a search
 * at scope `conversation` never matches the identifier index, a search with scope `all` does and
 * needs a tier that may write, a page cursor the client rewrote cannot reach the identifier
 * index at scope `conversation`, and Orca's timing figure never reaches a client.
 *
 * Two stub sessions share a word; one also holds a camel-case word whose middle part only the
 * identifier index holds. Tool output is not tested: Orca does not index it at the pinned commit
 * (`searchMessageRows` in `src/main/ai-vault-search/storage/session-search-message-rows.ts`), and
 * the stub writes only user and assistant turns. Made-up words only. Every terminal and worktree
 * it starts is closed and removed after the file.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import {
  closeTerminal,
  launchTerminalStub,
  type TerminalStub,
  uniqueName,
} from "../../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type ServerConnection,
  serverVariables,
} from "../../test-support/server/server-process.js";
import { wrapSearchCursor } from "./search-cursor.js";

/** Letters that stand in for digits, so every made-up word is letters only. */
const DIGIT_LETTERS = "ghijklmnop";
/** Orca's ranked cursor prefix (`session-search-ranked-cursor.ts`). */
const RANKED_CURSOR_PREFIX = "ss2.";
/** Long enough for the index to take in two stub sessions. */
const INDEX_WAIT_MS = 60_000;

/** One hit of Orca's raw answer, as far as this test reads it. */
interface RawHit {
  readonly title: string;
  readonly score: number;
  readonly evidence: { readonly snippet: string } | null;
}

/** Orca's raw search answer, as far as this test reads it. */
interface RawAnswer {
  readonly kind: string;
  readonly hits?: readonly RawHit[];
  readonly page?: { readonly cursor: string | null; readonly hasMore: boolean };
}

/** One frozen hit of Orca's ranked cursor: session row, message row, score, duplicates. */
interface FrozenHit {
  readonly s: number;
  readonly m: number | null;
  readonly score: number;
  readonly d: number;
}

/** Orca's ranked cursor, decoded. */
interface RankedCursor extends Record<string, unknown> {
  readonly o: number;
  readonly hits: readonly FrozenHit[];
}

/** What one call came to: Orca's answer, or the error code and reason. */
interface CallOutcome {
  readonly answer?: RawAnswer;
  readonly error?: { readonly code?: string; readonly reason?: string; readonly orcaCode?: string };
}

/** A made-up lowercase word, unique to this run. */
function uniqueWord(prefix: string): string {
  return uniqueName(prefix).replace(/[^a-z]/g, (digit) => DIGIT_LETTERS[Number(digit)] ?? "");
}

/** The word with its first letter in capitals. */
function capital(word: string): string {
  return `${word[0]?.toUpperCase()}${word.slice(1)}`;
}

/** Calls `cli:search` through a run tool; returns Orca's answer, or the error. */
async function runSearch(client: Client, tool: string, flags: Record<string, unknown>) {
  const result = await client.callTool({
    name: tool,
    arguments: { target: HARNESS_ENVIRONMENT_NAME, operation: "cli:search", flags },
  });
  return outcomeOf(result, (structured) => structured.untrusted as RawAnswer);
}

/** Calls orca_session_search; returns its output's hits as an answer, or the error. */
async function toolSearch(client: Client, args: Record<string, unknown>) {
  const result = await client.callTool({
    name: "orca_session_search",
    arguments: { target: HARNESS_ENVIRONMENT_NAME, ...args },
  });
  return outcomeOf(result, (structured) => typedAnswerOf(structured));
}

/** The typed tool's output, read as a raw answer: its hits' titles and snippets. */
function typedAnswerOf(structured: Record<string, unknown>): RawAnswer {
  const hits = structured.hits as { untrusted: { title: string; snippet?: string } }[];
  return {
    kind: structured.available === true ? "results" : "unavailable",
    hits: hits.map(({ untrusted }) => ({
      title: untrusted.title,
      score: 0,
      evidence: { snippet: untrusted.snippet ?? "" },
    })),
  };
}

/** A tool result as an outcome. */
function outcomeOf(
  result: Awaited<ReturnType<Client["callTool"]>>,
  read: (structured: Record<string, unknown>) => RawAnswer,
): CallOutcome {
  if (result.isError !== true) {
    return { answer: read(result.structuredContent as Record<string, unknown>) };
  }
  const [block] = result.content as { text: string }[];
  return { error: JSON.parse(block?.text ?? "{}").error };
}

/** The titles of an answer's hits. */
function titlesOf(outcome: CallOutcome): string[] {
  return (outcome.answer?.hits ?? []).map((hit) => hit.title);
}

/** Every snippet of an answer, joined. */
function snippetsOf(outcome: CallOutcome): string {
  return (outcome.answer?.hits ?? []).map((hit) => hit.evidence?.snippet ?? "").join("\n");
}

/** Orca's ranked cursor, decoded from base64url JSON. */
function decodeCursor(cursor: string): RankedCursor {
  const json = Buffer.from(cursor.slice(RANKED_CURSOR_PREFIX.length), "base64url").toString("utf8");
  return JSON.parse(json) as RankedCursor;
}

/** A ranked cursor, encoded as Orca encodes it. */
function encodeCursor(cursor: Record<string, unknown>): string {
  return `${RANKED_CURSOR_PREFIX}${Buffer.from(JSON.stringify(cursor)).toString("base64url")}`;
}

/** What a forged cursor names: the hits to load, and the plan and route to build snippets from. */
interface Forgery {
  readonly hits: readonly FrozenHit[];
  readonly terms: readonly string[];
  readonly route: string;
  /** Fields a client adds, which Orca must ignore. */
  readonly extra?: Record<string, unknown>;
}

/** A client, the tool it searches through, and the scope it asks for. */
interface Door {
  readonly client: Client;
  readonly tool: string;
  readonly scope: string;
}

/** One frozen hit of a real cursor, by index; throws when the cursor has none there. */
function frozen(real: RankedCursor, index: number): FrozenHit {
  const hit = real.hits[index];
  if (hit === undefined) {
    throw new Error("the real cursor names fewer sessions than the test made");
  }
  return hit;
}

/** A real cursor rewritten: its fences kept, everything a client may choose replaced. */
function forgeCursor(real: RankedCursor, forgery: Forgery): string {
  const plan = { literal: false, truncated: false, terms: forgery.terms };
  const retrieval = {
    route: forgery.route,
    plan: { ...plan, body: forgery.terms, phrase: forgery.terms },
  };
  return encodeCursor({ ...real, ...forgery.extra, o: 0, hits: forgery.hits, retrieval });
}

describe("session search's scope against the real Orca", () => {
  const shared = uniqueWord("wombat");
  const middle = uniqueWord("ridge");
  const camelWord = `Quokka${capital(middle)}Marker`;
  const linkPrompt = `Note ${shared} about ${camelWord} today`;
  const otherPrompt = `Note ${shared} again`;
  const stubs: TerminalStub[] = [];
  const data: DataDirectory[] = [];
  let observe: ServerConnection;
  let full: ServerConnection;

  beforeAll(async () => {
    assertInsideRunner();
    stubs.push(await launchTerminalStub({ name: "scope", prompt: linkPrompt }));
    stubs.push(await launchTerminalStub({ name: "scope", prompt: otherPrompt }));
    observe = await connectAt("observe");
    full = await connectAt("full");
    await waitFor(async () => ((await conversationPage(observe.client)).page ? true : undefined), {
      waitingFor: "both stub sessions in the search index",
      timeoutMs: INDEX_WAIT_MS,
    });
  });

  afterAll(async () => {
    await observe?.close();
    await full?.close();
    for (const directory of data) {
      directory.remove();
    }
    for (const stub of stubs) {
      await closeTerminal(stub.handle);
    }
    await removeCreatedWorktrees();
  });

  /** A stdio server at a tier, with a data directory of its own. */
  async function connectAt(tier: string): Promise<ServerConnection> {
    const directory = freshDataDirectory();
    data.push(directory);
    return connectStdioServer(serverVariables(directory.path, { ORCA_MCP_TIER: tier }));
  }

  /** The first page of one hit for the shared word, at a scope, with Orca's next-page cursor. */
  async function sharedPage(client: Client, tool: string, scope: string) {
    const outcome = await runSearch(client, tool, { query: shared, scope, limit: "1" });
    const cursor = outcome.answer?.page?.cursor;
    return { outcome, cursor: typeof cursor === "string" ? decodeCursor(cursor) : undefined };
  }

  /** The conversation page for the shared word, read at observe. */
  async function conversationPage(client: Client) {
    const { cursor } = await sharedPage(client, "orca_run_read", "conversation");
    return { page: cursor };
  }

  it("matches the camel-case word whole at scope conversation, and not its middle part", async () => {
    const whole = await runSearch(observe.client, "orca_run_read", {
      query: camelWord,
      scope: "conversation",
    });
    const part = await runSearch(observe.client, "orca_run_read", {
      query: middle,
      scope: "conversation",
    });
    const typed = await toolSearch(observe.client, { query: middle });

    expect(titlesOf(whole)).toEqual([linkPrompt]);
    expect(part.answer?.kind).toBe("results");
    expect(titlesOf(part)).toEqual([]);
    expect(typed.answer?.kind).toBe("results");
    expect(titlesOf(typed)).toEqual([]);
  });

  it("matches the middle part with scope all at a tier that may write", async () => {
    const run = await runSearch(full.client, "orca_run_write", { query: middle, scope: "all" });
    const typed = await toolSearch(full.client, { query: middle, scope: "all" });

    expect(titlesOf(run)).toEqual([linkPrompt]);
    expect(snippetsOf(run)).toContain(`[[${middle}]]`);
    expect(titlesOf(typed)).toEqual([linkPrompt]);
  });

  /**
   * Searches the shared word with a cursor forged from the real one a fresh first page returned,
   * on the same door and scope. A cursor the index refused as stale is forged again.
   */
  function forgedSearch(door: Door, forge: (real: RankedCursor, link: number) => Forgery) {
    return waitFor(
      async () => {
        const { outcome, cursor } = await sharedPage(door.client, door.tool, door.scope);
        if (cursor === undefined) {
          return undefined;
        }
        const link = titlesOf(outcome)[0] === linkPrompt ? 0 : 1;
        const forged = forgeCursor(cursor, forge(cursor, link));
        const flags = { query: shared, scope: door.scope, limit: "1", cursor: forged };
        const result = await runSearch(door.client, door.tool, flags);
        return result.answer?.kind === "stale-cursor" ? undefined : result;
      },
      { waitingFor: "a forged cursor on an unchanged index", timeoutMs: INDEX_WAIT_MS },
    );
  }

  /** A forgery naming the session with the camel-case word, with these terms and route. */
  function linkForgery(terms: readonly string[], route = "or", extra?: Record<string, unknown>) {
    return (real: RankedCursor, link: number): Forgery => ({
      hits: [frozen(real, link)],
      terms,
      route,
      ...(extra === undefined ? {} : { extra }),
    });
  }

  it("shows conversation text, never the identifier index, for a forged cursor at observe", async () => {
    const door = { client: observe.client, tool: "orca_run_read", scope: "conversation" };

    const part = await forgedSearch(door, linkForgery([middle]));
    const control = await forgedSearch(door, linkForgery([shared]));

    expect(titlesOf(part)).toEqual([linkPrompt]);
    expect(snippetsOf(part)).toBe("");
    expect(titlesOf(control)).toEqual([linkPrompt]);
    expect(snippetsOf(control)).toContain(`[[${shared}]]`);
  });

  it("shows the identifier index for the same forgery with scope all, at a tier that may write", async () => {
    const door = { client: full.client, tool: "orca_run_write", scope: "all" };

    const part = await forgedSearch(door, linkForgery([middle]));

    expect(titlesOf(part)).toEqual([linkPrompt]);
    expect(snippetsOf(part)).toContain(`[[${middle}]]`);
  });

  it.each([
    ["a quote that closes the term", (word: string) => `${word}" OR identifiers: "${word}`],
    [
      "a quote and parenthesis that close the scope",
      (word: string) => `${word}") OR (identifiers: "${word}`,
    ],
    ["a prefix star", (word: string) => `${word}*`],
    ["a column filter", (word: string) => `{identifiers tool_text}: ${word}`],
    ["a column prefix", (word: string) => `identifiers:${word}`],
    ["NEAR", (word: string) => `NEAR(${word} quokka)`],
  ])("gives FTS syntax in a forged term (%s) no effect", async (_label, term) => {
    const door = { client: observe.client, tool: "orca_run_read", scope: "conversation" };
    const outcomes = [];

    for (const route of ["or", "phrase", "and"]) {
      outcomes.push(await forgedSearch(door, linkForgery([term(middle)], route)));
    }

    expect(outcomes.map(titlesOf)).toEqual([[linkPrompt], [linkPrompt], [linkPrompt]]);
    expect(outcomes.map(snippetsOf)).toEqual(["", "", ""]);
  });

  it("ignores a scope or route the forged cursor claims", async () => {
    const door = { client: observe.client, tool: "orca_run_read", scope: "conversation" };
    const claims = { scope: "all", tier: "all", planner: { route: "phrase", tier: "all" } };

    const claimed = await forgedSearch(door, linkForgery([middle], "typo+phrase", claims));

    expect(titlesOf(claimed)).toEqual([linkPrompt]);
    expect(snippetsOf(claimed)).toBe("");
  });

  it("refuses a forged hit whose message is another session's, or none", async () => {
    const door = { client: observe.client, tool: "orca_run_read", scope: "conversation" };
    const crossed = (real: RankedCursor, link: number): Forgery => ({
      hits: [{ ...frozen(real, link), m: frozen(real, 1 - link).m }],
      terms: [shared],
      route: "or",
    });
    const missing = (real: RankedCursor, link: number): Forgery => ({
      hits: [{ ...frozen(real, link), m: Number.MAX_SAFE_INTEGER }],
      terms: [shared],
      route: "or",
    });

    const outcomes = [await forgedSearch(door, crossed), await forgedSearch(door, missing)];

    // Orca answers `malformed-cursor` (`session-search-retrieval.ts` hydrate), which its CLI
    // turns into the error `invalid_argument` (`cli/session-search/search.ts`).
    expect(outcomes.map((outcome) => outcome.answer)).toEqual([undefined, undefined]);
    expect(outcomes.map((outcome) => outcome.error)).toEqual([
      expect.objectContaining({ orcaCode: "invalid_argument" }),
      expect.objectContaining({ orcaCode: "invalid_argument" }),
    ]);
  });

  it("shows no identifier text through orca_session_search for a forged cursor", async () => {
    const binding = {
      target: HARNESS_ENVIRONMENT_NAME,
      query: shared,
      scope: "conversation",
    } as const;

    // A stale index answers invalid_arguments here; forge again from a fresh first page.
    const typed = await waitFor(
      async () => {
        const { outcome, cursor } = await sharedPage(
          observe.client,
          "orca_run_read",
          "conversation",
        );
        if (cursor === undefined) {
          return undefined;
        }
        const link = titlesOf(outcome)[0] === linkPrompt ? 0 : 1;
        const forged = forgeCursor(cursor, linkForgery([middle])(cursor, link));
        const wrapped = wrapSearchCursor(forged, binding);
        const result = await toolSearch(observe.client, {
          query: shared,
          limit: 1,
          cursor: wrapped,
        });
        return result.error?.code === "invalid_arguments" ? undefined : result;
      },
      { waitingFor: "a forged cursor on an unchanged index", timeoutMs: INDEX_WAIT_MS },
    );

    expect(titlesOf(typed)).toEqual([linkPrompt]);
    expect(snippetsOf(typed)).toBe("");
  });

  it("never shows Orca's timing figure, at observe through orca_run_read", async () => {
    const result = await observe.client.callTool({
      name: "orca_run_read",
      arguments: {
        target: HARNESS_ENVIRONMENT_NAME,
        operation: "cli:search",
        flags: { query: shared, scope: "conversation" },
      },
    });

    const answer = (result.structuredContent as { untrusted: Record<string, unknown> }).untrusted;
    expect(answer).toHaveProperty("hits");
    expect(answer).toHaveProperty("page");
    expect(answer).toHaveProperty("truncated");
    expect(answer).not.toHaveProperty("durationMs");
  });

  it("refuses a search without a scope, or with all, at observe", async () => {
    const noScope = await runSearch(observe.client, "orca_run_read", { query: middle });
    const all = await toolSearch(observe.client, { query: middle, scope: "all" });

    expect(noScope.error).toMatchObject({ code: "policy_denied", reason: "class_limit" });
    expect(all.error).toMatchObject({ code: "policy_denied", reason: "tier" });
  });
});
