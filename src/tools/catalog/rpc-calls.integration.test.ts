/**
 * Container integration tests for runtime methods (`rpc:`), through the real entry point, a real
 * MCP client, the policy gate and the native backend, against the harness server. A read runs at
 * `observe` over HTTP and is served by the native backend; a write is refused at `observe` with one
 * denial and runs at `full` with its effect read back; a large answer, which Orca stages, comes
 * back whole when the output limit allows it, and is refused unread, with an audited failure, when
 * it is over four times the limit; and every refusal the gate owns for runtime methods is one audited
 * denial with nothing run. No secret appears in an answer, the audit log or a log line. Every
 * worktree a test creates is removed after the file.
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
/** The harness server's 5,000-file fixture, whose listing Orca stages (over 4 MiB). */
const BIG_LISTING = "path:/home/orca/big-listing";
/** Orca's files.list limit at the pin (`MOBILE_FILE_LIST_LIMIT`). */
const LISTED_FILES = 5000;
const BYTES_PER_MEBIBYTE = 1024 * 1024;
/** The largest `ORCA_MCP_OUTPUT_LIMIT_BYTES`: 16 MiB. */
const LARGEST_OUTPUT_LIMIT = String(16 * BYTES_PER_MEBIBYTE);
/** Above this many bytes Orca stages a reply (`rpc.staged-reply.v1`) instead of sending one frame. */
const STAGED_REPLY_THRESHOLD_BYTES = 4 * BYTES_PER_MEBIBYTE;
/** Text the seeded README holds. */
const README_TEXT = "Integration harness project";
/** What no answer, audit line or log line may hold: a pairing link or a pairing code's key. */
const SECRET_SHAPES = /orca:\/\/|pairingCode|pairing-code/;

/** One audit line, as far as these tests read it. */
interface AuditLine {
  readonly event?: string;
  readonly tool?: string;
  readonly operation?: string;
  readonly decision?: string;
  readonly reason?: string;
  readonly args?: unknown;
  readonly outcome?: string;
  readonly errorCode?: string;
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

/** A runtime method's call on the harness. */
function onHarnessMethod(method: string, params?: Record<string, unknown>) {
  return {
    target: HARNESS_ENVIRONMENT_NAME,
    operation: `rpc:${method}`,
    ...(params === undefined ? {} : { params }),
  };
}

/** Creates a worktree on the harness, remembered for removal after the file. */
async function createWorktree(): Promise<string> {
  const created = await onHarness<{ worktree: { id: string } }>([
    "worktree",
    "create",
    `--name=rpc-${randomUUID().slice(0, 8)}`,
    `--repo=${PROJECT_REPO}`,
    "--setup=skip",
    "--no-parent",
  ]);
  const { id } = requireResult(created).worktree;
  rememberWorktree(id);
  return id;
}

/** A worktree as the CLI on the harness shows it; fails when the worktree is gone. */
async function showWorktree(worktreeId: string): Promise<{ id: string; comment?: string }> {
  const shown = await onHarness<{ worktree: { id: string; comment?: string } }>([
    "worktree",
    "show",
    `--worktree=id:${worktreeId}`,
  ]);
  return requireResult(shown).worktree;
}

/** The audit lines for one operation. */
function auditLinesOf(dataDirectory: string, operation: string): AuditLine[] {
  return auditText(dataDirectory)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AuditLine)
    .filter((line) => line.operation === operation);
}

/** Expects one denial for the reason, and nothing else, for one operation. */
function expectOneDenial(dataDirectory: string, operation: string, reason: string): void {
  expect(auditLinesOf(dataDirectory, operation)).toEqual([
    expect.objectContaining({ event: "decision", decision: "denied", reason }),
  ]);
}

/** Where to look for secrets, and the literal secrets to look for beside the shapes. */
interface SecretSearch {
  readonly answers: readonly ToolAnswer[];
  readonly logText?: string;
  readonly secrets?: readonly string[];
}

/** Expects no secret shape, nor any given secret, in the audit log, the answers or the log text. */
function expectNoSecret(dataDirectory: string, search: SecretSearch): void {
  const answerTexts = search.answers.map((answer) => answer.text);
  const texts = [auditText(dataDirectory), search.logText ?? "", ...answerTexts];
  const secrets = search.secrets ?? [];
  // Booleans only: a failed string assertion would print the text, secrets and all.
  expect(texts.some((text) => SECRET_SHAPES.test(text))).toBe(false);
  expect(texts.some((text) => secrets.some((secret) => text.includes(secret)))).toBe(false);
}

beforeAll(() => assertInsideRunner());

afterAll(async () => {
  await removeCreatedWorktrees();
});

describe("runtime methods over HTTP at the observe tier", () => {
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

  it("rpc:git.diff through orca_run_read at the observe tier over HTTP", async () => {
    const params = { worktree: `id:${worktreeId}`, filePath: "README.md", staged: false };

    const ran = await keep("orca_run_read", onHarnessMethod("git.diff", params));

    expect(ran.error).toBeUndefined();
    expect(ran.structured).toMatchObject({
      operation: "rpc:git.diff",
      operationClass: "read",
      backend: "native",
    });
    expect(JSON.stringify(ran.structured.untrusted).includes(README_TEXT)).toBe(true);
  });

  it("runs rpc:status.get on the paired target, served by the native backend", async () => {
    const ran = await keep("orca_run_read", onHarnessMethod("status.get"));

    expect(ran.structured).toMatchObject({ backend: "native", operationClass: "read" });
    expect(typeof ran.structured.untrusted).toBe("object");
  });

  it("refuses a write method at observe, with one denial and nothing run", async () => {
    const before = (await showWorktree(worktreeId)).comment;
    const params = { worktree: `id:${worktreeId}`, comment: "observe must not write" };

    const refused = await keep("orca_run_write", onHarnessMethod("worktree.set", params));

    expect(refused.error).toMatchObject({ code: "policy_denied", reason: "tier" });
    expectOneDenial(data.path, "rpc:worktree.set", "tier");
    expect((await showWorktree(worktreeId)).comment).toBe(before);
  });

  it("refuses a method the catalog lacks over HTTP, with one denial", async () => {
    const refused = await keep("orca_run_read", onHarnessMethod("no.suchMethod"));

    expect(refused.error).toMatchObject({ reason: "uncatalogued_over_http" });
    expectOneDenial(data.path, "rpc:no.suchMethod", "uncatalogued_over_http");
  });

  it("refuses a parameter the method does not declare, with one denial", async () => {
    const params = { worktree: `id:${worktreeId}`, notAParameter: true };

    const refused = await keep("orca_run_read", onHarnessMethod("git.status", params));

    expect(refused.error).toMatchObject({ reason: "arguments_refused" });
    expectOneDenial(data.path, "rpc:git.status", "arguments_refused");
  });

  it("records each call's parameter names, never their values, and no secret anywhere", async () => {
    await auditRecordsAfter(data.path, "orca_run_read", 2);

    const diff = auditLinesOf(data.path, "rpc:git.diff");

    expect(diff.map((line) => [line.event, line.decision])).toEqual([
      ["decision", "allowed"],
      ["outcome", undefined],
    ]);
    expect(JSON.stringify(diff[0]?.args)).not.toContain("README.md");
    expectNoSecret(data.path, { answers, logText: http.logText(), secrets: [token] });
  });
});

describe("runtime methods over stdio at the full tier", () => {
  const answers: ToolAnswer[] = [];
  let data: DataDirectory;
  let server: ServerConnection;
  let worktreeId: string;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "full" }));
    worktreeId = await createWorktree();
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  async function keep(name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
    const answer = await callTool(server.client, name, args);
    answers.push(answer);
    return answer;
  }

  it("runs a write method, and its effect reads back", async () => {
    const comment = `rpc-${randomUUID().slice(0, 8)}`;
    const params = { worktree: `id:${worktreeId}`, comment };

    const written = await keep("orca_run_write", onHarnessMethod("worktree.set", params));

    expect(written.structured).toMatchObject({ operationClass: "write", backend: "native" });
    expect((await showWorktree(worktreeId)).comment).toBe(comment);
  });

  it("refuses a parameter that names another runtime, and the worktree stays", async () => {
    const params = { worktree: `id:${worktreeId}`, hostId: "runtime:another-runtime" };

    const refused = await keep("orca_run_write", onHarnessMethod("worktree.rm", params));

    expect(refused.error).toMatchObject({ reason: "arguments_refused" });
    expectOneDenial(data.path, "rpc:worktree.rm", "arguments_refused");
    expect((await showWorktree(worktreeId)).id).toBe(worktreeId);
  });

  it("refuses a claimed caller identity, with one denial", async () => {
    const params = { terminalPaneKey: "pane-claimed" };

    const refused = await keep("orca_run_write", onHarnessMethod("orchestration.check", params));

    expect(refused.error).toMatchObject({ reason: "arguments_refused" });
    expectOneDenial(data.path, "rpc:orchestration.check", "arguments_refused");
  });

  it("refuses a method that mints a pairing offer, with one denial and nothing sent", async () => {
    const refused = await keep("orca_run_write", onHarnessMethod("pairing.createOffer", {}));

    expect(refused.error).toMatchObject({ reason: "arguments_refused" });
    expect(refused.text).toContain("returns pairing material");
    // One decision and no outcome: the backend was never called. Orca has no method that lists
    // offers alone; `pair devices` lists unused ones only on the server's owner socket.
    expectOneDenial(data.path, "rpc:pairing.createOffer", "arguments_refused");
  });

  it("refuses, unread, a staged answer over four times the output limit, and audits it", async () => {
    const ran = await keep(
      "orca_run_read",
      onHarnessMethod("files.list", { worktree: BIG_LISTING }),
    );

    expect(ran.error).toMatchObject({ code: "internal", retryable: false });
    expect(ran.error?.message).toContain("longer than this server reads at once");
    expect(auditLinesOf(data.path, "rpc:files.list")).toEqual([
      expect.objectContaining({ event: "decision", decision: "allowed" }),
      expect.objectContaining({ event: "outcome", outcome: "failed", errorCode: "internal" }),
    ]);
  });

  it("writes no secret in an answer or the audit log", () => {
    expectNoSecret(data.path, { answers });
  });
});

describe("runtime methods with the largest output limit", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    const variables = { ORCA_MCP_OUTPUT_LIMIT_BYTES: LARGEST_OUTPUT_LIMIT };
    server = await connectStdioServer(serverVariables(data.path, variables));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("returns a large staged answer whole", async () => {
    const ran = await callTool(
      server.client,
      "orca_run_read",
      onHarnessMethod("files.list", { worktree: BIG_LISTING }),
    );

    const listing = ran.structured.untrusted as { files: unknown[]; truncated: boolean };
    expect(ran.structured).toMatchObject({ backend: "native" });
    expect(ran.structured.truncated).toBeUndefined();
    expect(listing.files).toHaveLength(LISTED_FILES);
    expect(ran.text.length).toBeGreaterThan(STAGED_REPLY_THRESHOLD_BYTES);
  });
});

describe("runtime methods denied by an operator pattern", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_DENY: "rpc:git.*" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("refuses a method the pattern matches, with one denial and nothing run", async () => {
    const refused = await callTool(
      server.client,
      "orca_run_read",
      onHarnessMethod("git.status", { worktree: "id:unused" }),
    );

    expect(refused.error).toMatchObject({ reason: "denied_by_pattern" });
    expectOneDenial(data.path, "rpc:git.status", "denied_by_pattern");
  });
});
