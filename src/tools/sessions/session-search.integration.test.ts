/**
 * Container integration test for orca_session_search through the real entry point and a real MCP
 * client over stdio at the observe tier: three stub sessions hold a word no other run uses, and a
 * page of two is followed by the cursor to the third. Every terminal and worktree it starts is
 * closed and removed after the file.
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

/** Sessions whose transcripts hold the word. */
const SESSION_COUNT = 3;
/** Hits per page: fewer than the sessions, so there is a second page. */
const PAGE_SIZE = 2;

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

/** The error code of a search that must fail. */
async function searchError(client: Client, args: Record<string, unknown>): Promise<string> {
  const result = await search(client, args);
  expect(result.isError).toBe(true);
  const [block] = result.content as { text: string }[];
  return JSON.parse(block?.text ?? "{}").error?.code;
}

describe("orca_session_search over stdio at the observe tier", () => {
  const token = uniqueName("quokkazephyr").replace("-", "");
  const stubs: TerminalStub[] = [];
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    assertInsideRunner();
    for (let index = 0; index < SESSION_COUNT; index += 1) {
      stubs.push(await launchTerminalStub({ name: "search", prompt: `${token} prompt ${index}` }));
    }
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "observe" }));
  });

  afterAll(async () => {
    await server?.close();
    data?.remove();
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

  it("passes a flag-like query as words, never as a flag", async () => {
    const output = await searchOutput(server.client, { query: `--environment=local ${token}` });

    expect(output.available).toBe(true);
  });
});
