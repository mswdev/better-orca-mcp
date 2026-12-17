/**
 * Container integration tests for the catalog tools, through the real entry point and a real MCP
 * client against the harness server. A client finds a command no curated tool calls, describes it
 * and runs it at `observe`; a `write` is refused at `observe` and `message` and runs at `full`.
 * Every attempt leaves one audit decision with the class the gate applied, and no secret appears
 * in a result or the audit log. Every worktree a test creates is removed after the file.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { onHarness, requireResult } from "../../test-support/agents/harness-client.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  auditRecordsAfter,
  auditText,
  connectHttpClient,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type HttpServer,
  randomBearerToken,
  type ServerConnection,
  serverVariables,
  startHttpServer,
} from "../../test-support/server/server-process.js";

/** The harness server's seeded repository. */
const PROJECT_REPO = "path:/home/orca/project";
/** A read no curated tool calls. */
const LIST_OPERATION = "cli:worktree list";
/** A read no curated tool calls, used to see a write's effect. */
const SHOW_OPERATION = "cli:worktree show";
/** A write: it changes a worktree's comment. */
const SET_OPERATION = "cli:worktree set";
/** What the audit log must never hold. */
const AUDIT_SECRET_SHAPES = /orca:\/\/|pairing-code|pairingCode/;
/**
 * What a tool's answer must never hold: a pairing link or a pairing code under its key. The bare
 * flag name `pairing-code` is allowed, because `orca_describe` lists it among the flags this server
 * refuses.
 */
const ANSWER_SECRET_SHAPES = /orca:\/\/|pairingCode/;

/** One audit line, as far as these tests read it. */
interface AuditLine {
  readonly event?: string;
  readonly tool?: string;
  readonly operation?: string;
  readonly class?: string | null;
  readonly decision?: string;
  readonly reason?: string;
}

/** A tool's result, with its error when it failed. */
interface ToolAnswer {
  readonly isError: boolean;
  readonly structured: Record<string, unknown>;
  readonly error?: Record<string, unknown>;
  readonly text: string;
}

/** Calls a tool and keeps what it answered. */
async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolAnswer> {
  const result = await client.callTool({ name, arguments: args });
  const text = JSON.stringify(result.content);
  const [block] = result.content as { text: string }[];
  const error = result.isError ? JSON.parse(block?.text ?? "{}").error : undefined;
  const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
  return { isError: result.isError === true, structured, error, text };
}

/** Creates a worktree on the harness, remembered for removal after the file. */
async function createWorktree(): Promise<string> {
  const created = await onHarness<{ worktree: { id: string } }>([
    "worktree",
    "create",
    `--name=catalog-${randomUUID().slice(0, 8)}`,
    `--repo=${PROJECT_REPO}`,
    "--setup=skip",
    "--no-parent",
  ]);
  const { id } = requireResult(created).worktree;
  rememberWorktree(id);
  return id;
}

/** The `worktree set` call that changes a worktree's comment. */
function setComment(worktreeId: string, comment: string): Record<string, unknown> {
  return {
    target: HARNESS_ENVIRONMENT_NAME,
    operation: SET_OPERATION,
    flags: { worktree: `id:${worktreeId}`, comment },
  };
}

/** The audit lines a tool wrote for one operation. */
function auditLinesOf(dataDirectory: string, tool: string, operation: string): AuditLine[] {
  return auditText(dataDirectory)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine)
    .filter((line) => line.tool === tool && line.operation === operation);
}

/** Expects one refused attempt: one denial for the tier, with the class, and nothing run. */
function expectOneTierDenial(dataDirectory: string, operationClass: string): void {
  const lines = auditLinesOf(dataDirectory, "orca_run_write", SET_OPERATION);

  expect(lines).toEqual([
    expect.objectContaining({
      event: "decision",
      decision: "denied",
      reason: "tier",
      class: operationClass,
    }),
  ]);
}

/** Expects no secret in the audit log or in the given answers, nor any of the given secrets. */
function expectNoSecret(
  dataDirectory: string,
  answers: readonly ToolAnswer[],
  secrets: readonly string[] = [],
): void {
  const audit = auditText(dataDirectory);
  const texts = [audit, ...answers.map((answer) => answer.text)];
  // Booleans only: a failed string assertion would print the text, secrets and all.
  expect(AUDIT_SECRET_SHAPES.test(audit)).toBe(false);
  expect(answers.some((answer) => ANSWER_SECRET_SHAPES.test(answer.text))).toBe(false);
  expect(texts.some((text) => secrets.some((secret) => text.includes(secret)))).toBe(false);
}

beforeAll(() => assertInsideRunner());

afterAll(async () => {
  await removeCreatedWorktrees();
});

describe("the catalog tools over HTTP at the observe tier", () => {
  const token = randomBearerToken();
  const answers: ToolAnswer[] = [];
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;
  let worktreeId: string;

  beforeAll(async () => {
    data = freshDataDirectory();
    const variables = { MCP_HTTP_BEARER_TOKEN: token, ORCA_MCP_TIER: "observe" };
    http = await startHttpServer(serverVariables(data.path, variables));
    connection = await connectHttpClient(http.url, token);
    worktreeId = await createWorktree();
  });

  afterAll(async () => {
    await connection.close();
    await http.stop();
    data.remove();
  });

  async function keep(name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    const answer = await callTool(connection.client, name, args);
    answers.push(answer);
    return answer;
  }

  it("finds a command no curated tool calls", async () => {
    const found = await keep("orca_search", { query: "list worktrees", limit: 50 });

    expect(found.isError).toBe(false);
    expect(found.structured.commands).toContainEqual(
      expect.objectContaining({
        operation: LIST_OPERATION,
        operationClass: "read",
        installed: "available",
      }),
    );
    // The runner's Orca CLI is the pinned release, so its own command list was read and compared.
    expect(found.structured.installedCli).toMatchObject({ compared: true });
  });

  it("describes it as a read no curated tool calls", async () => {
    const described = await keep("orca_describe", { operation: LIST_OPERATION });

    expect(described.structured).toMatchObject({
      operation: LIST_OPERATION,
      operationClass: "read",
      curated: false,
    });
  });

  it("runs it with orca_run_read and returns the harness's answer as untrusted data", async () => {
    const ran = await keep("orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: LIST_OPERATION,
    });

    expect(ran.isError).toBe(false);
    expect(ran.structured).toMatchObject({ operationClass: "read", confirmedByHuman: false });
    expect(JSON.stringify(ran.structured.untrusted).includes(worktreeId)).toBe(true);
  });

  it("refuses a write with orca_run_write for the tier, and runs nothing", async () => {
    const refused = await keep("orca_run_write", setComment(worktreeId, "observe"));

    expect(refused.error).toMatchObject({ code: "policy_denied", reason: "tier" });
    expectOneTierDenial(data.path, "write");
  });

  it("writes one decision per run with its class, the read's outcome, and no secret", async () => {
    await auditRecordsAfter(data.path, "orca_run_read", 1);

    const reads = auditLinesOf(data.path, "orca_run_read", LIST_OPERATION);

    expect(reads.map((line) => [line.event, line.class, line.decision])).toEqual([
      ["decision", "read", "allowed"],
      ["outcome", "read", undefined],
    ]);
    expectNoSecret(data.path, answers, [token]);
  });
});

describe("the catalog tools over stdio at the message tier", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "message" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("refuses a write for the tier, with one denial and no secret", async () => {
    const worktreeId = await createWorktree();

    const refused = await callTool(server.client, "orca_run_write", setComment(worktreeId, "m"));

    expect(refused.error).toMatchObject({ code: "policy_denied", reason: "tier" });
    expectOneTierDenial(data.path, "write");
    expectNoSecret(data.path, [refused]);
  });
});

describe("the catalog tools over stdio at the full tier", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "full" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("runs a write, which a read then shows, with one decision each and no secret", async () => {
    const worktreeId = await createWorktree();
    const comment = `catalog tools ${randomUUID().slice(0, 8)}`;

    const written = await callTool(
      server.client,
      "orca_run_write",
      setComment(worktreeId, comment),
    );
    const shown = await callTool(server.client, "orca_run_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: SHOW_OPERATION,
      flags: { worktree: `id:${worktreeId}` },
    });

    expect(written.structured).toMatchObject({ operationClass: "write", confirmedByHuman: false });
    expect(shown.structured.untrusted).toMatchObject({ worktree: { comment } });
    await auditRecordsAfter(data.path, "orca_run_read", 1);
    const writes = auditLinesOf(data.path, "orca_run_write", SET_OPERATION);
    expect(writes.map((line) => [line.event, line.class, line.decision])).toEqual([
      ["decision", "write", "allowed"],
      ["outcome", "write", undefined],
    ]);
    expectNoSecret(data.path, [written, shown]);
  });
});
