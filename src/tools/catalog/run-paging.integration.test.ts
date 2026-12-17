/**
 * Container integration test for paging a long answer: through the real entry point and a real
 * MCP client over stdio against the harness server, at the smallest output limit. A worktree list
 * comes back in pages that join to its JSON text, each cursor works once, every page read leaves a
 * `page_read` record before it is returned, and no cursor reaches the audit log. Every worktree it creates is removed
 * after the file.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TRUNCATION_MARKER } from "../../policy/access/untrusted-text.js";
import { onHarness, requireResult } from "../../test-support/agents/harness-client.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  auditRecordsAfter,
  auditText,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type ServerConnection,
  serverVariables,
} from "../../test-support/server/server-process.js";

/** The harness server's seeded repository. */
const PROJECT_REPO = "path:/home/orca/project";
/** The smallest output limit, so a short worktree list takes several pages. */
const OUTPUT_LIMIT_BYTES = "1024";
/** Worktrees made for the list, so it is longer than a page whatever else the harness has. */
const WORKTREE_COUNT = 3;

/** One page of the answer, as the run tools and `orca_run_page` return it. */
interface Page {
  readonly target: string;
  readonly operation: string;
  readonly untrusted: unknown;
  readonly truncated?: true;
  readonly nextCursor?: string;
}

/** Calls a tool, and returns its structured result or its error. */
async function callTool(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  const [block] = result.content as { text: string }[];
  const error = result.isError ? JSON.parse(block?.text ?? "{}").error : undefined;
  return { page: result.structuredContent as unknown as Page, error };
}

/** Creates a worktree on the harness, remembered for removal after the file. */
async function createWorktree(): Promise<string> {
  const created = await onHarness<{ worktree: { id: string } }>([
    "worktree",
    "create",
    `--name=paging-${randomUUID().slice(0, 8)}`,
    `--repo=${PROJECT_REPO}`,
    "--setup=skip",
    "--no-parent",
  ]);
  const { id } = requireResult(created).worktree;
  rememberWorktree(id);
  return id;
}

/** A page's share of the answer's JSON text. */
function pageText(page: Page): string {
  const text = page.untrusted as string;
  return page.truncated === true ? text.slice(0, -TRUNCATION_MARKER.length) : text;
}

beforeAll(() => assertInsideRunner());

afterAll(async () => {
  await removeCreatedWorktrees();
});

describe("a long answer from orca_run_read, over stdio", () => {
  let data: DataDirectory;
  let server: ServerConnection;
  const worktreeIds: string[] = [];

  beforeAll(async () => {
    data = freshDataDirectory();
    const variables = { ORCA_MCP_TIER: "observe", ORCA_MCP_OUTPUT_LIMIT_BYTES: OUTPUT_LIMIT_BYTES };
    server = await connectStdioServer(serverVariables(data.path, variables));
    for (let index = 0; index < WORKTREE_COUNT; index += 1) {
      worktreeIds.push(await createWorktree());
    }
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("comes in pages that join to its JSON text, with one-use cursors and a record each", async () => {
    const first = await callTool(server.client, "orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: "cli:worktree list",
    });
    const pages = [first.page];
    const cursors: string[] = [];
    for (let page = first.page; page.nextCursor !== undefined; ) {
      cursors.push(page.nextCursor);
      const args = { target: page.target, operation: page.operation, cursor: page.nextCursor };
      page = (await callTool(server.client, "orca_run_page", args)).page;
      pages.push(page);
    }
    const again = await callTool(server.client, "orca_run_page", {
      target: first.page.target,
      operation: first.page.operation,
      cursor: cursors[0],
    });
    // A returned page's record is written before the page is; the first call's outcome is queued.
    await auditRecordsAfter(data.path, "orca_run_read", 1);

    const joined = pages.map(pageText).join("");
    expect(pages.length).toBeGreaterThan(1);
    expect(worktreeIds.every((id) => joined.includes(id))).toBe(true);
    expect(() => JSON.parse(joined)).not.toThrow();
    expect(again.error).toMatchObject({ code: "invalid_arguments" });
    const audit = auditText(data.path);
    // Booleans only: a failed string assertion would print the text.
    expect(cursors.some((cursor) => audit.includes(cursor))).toBe(false);
    const returned = audit
      .split("\n")
      .filter(
        (line) => line.includes('"event":"page_read"') && line.includes('"result":"returned"'),
      );
    expect(returned).toHaveLength(pages.length - 1);
  });
});
