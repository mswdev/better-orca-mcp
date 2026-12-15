/**
 * Container integration test for orca_session_search through the real entry point and a real MCP
 * client over stdio at the observe tier: three stub sessions hold a word no other run uses, and a
 * page of two is followed by the cursor to the third. A second server, at the full tier, searches
 * with scope `all` for the snippet rule. Every terminal and worktree it starts is closed and removed
 * after the file.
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
import {
  assertInsideRunner,
  HARNESS_ENVIRONMENT_NAME,
  runOrcaJson,
} from "../../test-support/orca-cli.js";
import { identifierTerms } from "../../test-support/redaction/identifier-terms.js";
import {
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type ServerConnection,
  serverVariables,
} from "../../test-support/server/server-process.js";
import { isIdentifierIndexForm, WITHHELD_IDENTIFIER_SNIPPET } from "./search-hits.js";

/** Sessions whose transcripts hold the word. */
const SESSION_COUNT = 3;
/** Hits per page: fewer than the sessions, so there is a second page. */
const PAGE_SIZE = 2;

/** A made-up build id: letters and digits, long enough for the snippet rule to withhold. */
const DIGIT_TERM = "build7k2m9x4q8w3z5";
/** Letters that stand for the digits of a unique name, so a word stays letters only. */
const DIGIT_LETTERS = "ghijklmnop";

/** What to re-check when Orca's identifier column stops giving the snippet the rule expects. */
const IDENTIFIER_COLUMN_CHANGED =
  "Orca's identifier column or snippet choice changed: re-check the snippet rule in search-hits.ts";
/** What to re-check when a snippet from the prompt as written is withheld or changed. */
const PROSE_SNIPPET_CHANGED =
  "Orca's snippet from the prompt as written changed, or the rule withheld it: re-check the snippet rule in search-hits.ts";

/** Orca's own search answer, as far as this test reads it. */
interface RawSearch {
  kind: string;
  hits?: { evidence: { snippet: string } | null }[];
}

/** What orca_session_search returns. */
interface SearchOutput {
  available: boolean;
  hits: { untrusted: { title: string; sessionId?: string; snippet?: string } }[];
  hasMore?: boolean;
  nextCursor?: string;
}

/** One search call on the harness. */
function search(client: Client, args: Record<string, unknown>) {
  return client.callTool({
    name: "orca_session_search",
    arguments: { target: HARNESS_ENVIRONMENT_NAME, ...args },
  });
}

/** The output of a search that must succeed. */
async function searchOutput(client: Client, args: Record<string, unknown>) {
  const result = await search(client, args);
  expect(result.isError, JSON.stringify(result.content).slice(0, 400)).toBeFalsy();
  return result.structuredContent as SearchOutput;
}

/** A unique word of lowercase letters only. */
function uniqueWord(prefix: string): string {
  return uniqueName(prefix).replace(/[^a-z]/g, (digit) => DIGIT_LETTERS[Number(digit)] ?? "");
}

/** The snippet of Orca's first hit for a query, asked of the CLI directly, once indexed. */
function orcaSnippet(query: string): Promise<string> {
  return waitFor(
    async () => {
      const answer = await runOrcaJson<RawSearch>(
        ["search", `--query=${query}`, "--scope=all", "--environment", HARNESS_ENVIRONMENT_NAME],
        { redaction: "content" },
      );
      return answer.result?.hits?.[0]?.evidence?.snippet;
    },
    { waitingFor: "the search index to hold the identifier session" },
  );
}

/** The error code of a search that must fail. */
async function searchError(client: Client, args: Record<string, unknown>): Promise<string> {
  const result = await search(client, args);
  expect(result.isError).toBe(true);
  const [block] = result.content as { text: string }[];
  return JSON.parse(block?.text ?? "{}").error?.code;
}

describe("orca_session_search over stdio at the observe tier", () => {
  const token = uniqueName("quokkazephyr").replace("-", "");
  const middle = uniqueWord("ridge");
  const control = uniqueWord("beacon");
  const identifierPrompt = `Pair with Quokka${middle[0]?.toUpperCase()}${middle.slice(1)}Marker-${DIGIT_TERM} for the tablet ${control} now`;
  const typedWord = uniqueWord("lantern");
  const lowercasePrompt = `yes please do that and run the tests again ${typedWord}`;
  const stubs: TerminalStub[] = [];
  let data: DataDirectory;
  let server: ServerConnection;
  let fullData: DataDirectory;
  let full: ServerConnection;

  beforeAll(async () => {
    assertInsideRunner();
    for (let index = 0; index < SESSION_COUNT; index += 1) {
      stubs.push(await launchTerminalStub({ name: "search", prompt: `${token} prompt ${index}` }));
    }
    stubs.push(await launchTerminalStub({ name: "search", prompt: identifierPrompt }));
    stubs.push(await launchTerminalStub({ name: "search", prompt: lowercasePrompt }));
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "observe" }));
    fullData = freshDataDirectory();
    full = await connectStdioServer(serverVariables(fullData.path, { ORCA_MCP_TIER: "full" }));
  });

  afterAll(async () => {
    await server?.close();
    await full?.close();
    data?.remove();
    fullData?.remove();
    for (const stub of stubs) {
      await closeTerminal(stub.handle);
    }
    await removeCreatedWorktrees();
  });

  it("pages through three sessions two at a time, with Orca's cursor passed back", async () => {
    const first = await waitFor(
      async () => {
        const page = await searchOutput(server.client, { query: token, limit: PAGE_SIZE });
        return page.hits.length === PAGE_SIZE && page.nextCursor !== undefined ? page : undefined;
      },
      { waitingFor: "the search index to hold the three sessions" },
    );

    const second = await searchOutput(server.client, {
      query: token,
      limit: PAGE_SIZE,
      cursor: first.nextCursor,
    });

    expect(first).toMatchObject({ available: true, hasMore: true });
    expect(second).toMatchObject({ available: true, hasMore: false });
    expect(second.hits).toHaveLength(SESSION_COUNT - PAGE_SIZE);
    expect(second.nextCursor).toBeUndefined();
    const titles = [...first.hits, ...second.hits].map((hit) => hit.untrusted.title).sort();
    expect(titles).toEqual([0, 1, 2].map((index) => `${token} prompt ${index}`));
    expect(first.hits[0]?.untrusted.snippet).toContain(`[[${token}]]`);
  });

  it("refuses the cursor with another query, and one it did not give out", async () => {
    const first = await searchOutput(server.client, { query: token, limit: PAGE_SIZE });

    const otherQuery = await searchError(server.client, {
      query: `${token} other`,
      cursor: first.nextCursor,
    });
    const notOurs = await searchError(server.client, { query: token, cursor: "ss2.eyJ2IjoyfQ" });

    expect([otherQuery, notOurs]).toEqual(["invalid_arguments", "invalid_arguments"]);
  });

  it("withholds a snippet from Orca's identifier column at scope all, and keeps one as written", async () => {
    const expectedTerms = identifierTerms(identifierPrompt).map((term) =>
      term === middle ? `[[${term}]]` : term,
    );

    const orcaShadowSnippet = await orcaSnippet(middle);
    // Only scope `all`, at a tier that may write, reads the identifier column at all.
    const shadow = await searchOutput(full.client, { query: middle, scope: "all" });
    const prose = await searchOutput(server.client, { query: control });

    expect(orcaShadowSnippet, IDENTIFIER_COLUMN_CHANGED).toBe(expectedTerms.join(" "));
    expect(shadow.hits[0]?.untrusted.snippet, IDENTIFIER_COLUMN_CHANGED).toBe(
      WITHHELD_IDENTIFIER_SNIPPET,
    );
    expect(prose.hits[0]?.untrusted.snippet, PROSE_SNIPPET_CHANGED).toContain(`[[${control}]]`);
    expect(prose.hits[0]?.untrusted.snippet, PROSE_SNIPPET_CHANGED).toContain(`-${DIGIT_TERM}`);
  });

  it("shows the snippet of a message typed all in lowercase at the default scope", async () => {
    const found = await waitFor(
      async () => {
        const output = await searchOutput(server.client, { query: typedWord });
        return output.hits.length > 0 ? output : undefined;
      },
      { waitingFor: "the search index to hold the lowercase session" },
    );

    const snippet = String(found.hits[0]?.untrusted.snippet);

    expect(snippet).toContain(`[[${typedWord}]]`);
    expect(isIdentifierIndexForm(snippet)).toBe(true);
  });

  it("passes a flag-like query as words, never as a flag", async () => {
    const output = await searchOutput(server.client, { query: `--environment=local ${token}` });

    expect(output.available).toBe(true);
  });
});
