/**
 * Container integration tests for the served tools, through the real entry point and a real MCP
 * client. They run only inside the harness runner container, which is paired with the harness
 * server as `harness` and has no Orca runtime of its own (so `local` is unreachable). Every
 * worktree a test creates is removed after the file.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOrcaPin } from "../config/orca-pin.js";
import { onHarness, requireResult } from "../test-support/agents/harness-client.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../test-support/orca-cli.js";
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
  settledAuditRecords,
  settledAuditText,
  startHttpServer,
} from "../test-support/server/server-process.js";

/** The harness server's seeded repository. */
const PROJECT_REPO = "path:/home/orca/project";
const PINNED_VERSION = loadOrcaPin().version;
const TOOL_NAMES = [
  "orca_targets",
  "orca_worktree_list",
  "orca_fleet_status",
  "orca_agent_list",
  "orca_agent_read",
  "orca_events_since",
  "orca_session_search",
  "orca_agent_send",
  "orca_agent_wait",
  "orca_agent_respond",
  "orca_work_start",
  "orca_search",
  "orca_describe",
  "orca_run_read",
  "orca_run_write",
  "orca_run_page",
  "orca_execute",
];
/** The tools that act; each declares its worst case. */
const ACTING_TOOL_NAMES = new Set([
  "orca_agent_send",
  "orca_agent_respond",
  "orca_work_start",
  "orca_run_write",
  "orca_execute",
]);
/** The tools that run any catalogued command, some of which reach services outside Orca. */
const OPEN_WORLD_TOOL_NAMES = new Set(["orca_run_read", "orca_run_write", "orca_execute"]);
/** The tools that only read but are not idempotent: a cursor works once. */
const SINGLE_USE_TOOL_NAMES = new Set(["orca_run_page"]);
const ACTING_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

interface TargetItem {
  name: string;
  kind: string;
  health?: {
    healthy: boolean;
    reachable: boolean;
    orcaVersion?: string;
    comparedWithPinnedRelease?: string;
    missingCapabilities?: string[] | string;
  };
}

interface WorktreeItem {
  target: string;
  untrusted: { worktreeId?: string; title: string; branch: string };
}

/** The structured output of a successful call. */
async function call<Output>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Output> {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBeFalsy();
  return result.structuredContent as Output;
}

/** The error of a failed call. */
async function callError(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError).toBe(true);
  const [block] = result.content as { text: string }[];
  return JSON.parse(block?.text ?? "{}").error as Record<string, unknown>;
}

/** Every worktree on the harness, following the cursor to the end. */
async function harnessWorktrees(client: Client): Promise<WorktreeItem[]> {
  const worktrees: WorktreeItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await call<{ worktrees: WorktreeItem[]; nextCursor?: string }>(
      client,
      "orca_worktree_list",
      {
        target: HARNESS_ENVIRONMENT_NAME,
        ...(cursor === undefined ? {} : { cursor }),
      },
    );
    worktrees.push(...page.worktrees);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return worktrees;
}

/** Creates a worktree on the harness, remembered for removal after the file. */
async function createWorktree(): Promise<{ id: string; name: string }> {
  const name = `tools-${randomUUID().slice(0, 8)}`;
  const created = await onHarness<{ worktree: { id: string } }>([
    "worktree",
    "create",
    `--name=${name}`,
    `--repo=${PROJECT_REPO}`,
    "--setup=skip",
    "--no-parent",
  ]);
  const { id } = requireResult(created).worktree;
  rememberWorktree(id);
  return { id, name };
}

/** The tool listing checks both transports share. */
async function expectBothToolsListed(client: Client): Promise<void> {
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);
  for (const tool of tools) {
    const annotations = ACTING_TOOL_NAMES.has(tool.name)
      ? ACTING_ANNOTATIONS
      : READ_ONLY_ANNOTATIONS;
    expect(tool.annotations).toEqual({
      ...annotations,
      ...(SINGLE_USE_TOOL_NAMES.has(tool.name) ? { idempotentHint: false } : {}),
      openWorldHint: OPEN_WORLD_TOOL_NAMES.has(tool.name),
    });
    expect(tool.inputSchema.type).toBe("object");
    expect(tool.outputSchema?.type).toBe("object");
  }
}

/** The harness target, healthy at the pinned release, with every capability this server uses. */
function expectHealthyHarness(targets: TargetItem[]): void {
  expect(targets.find((target) => target.name === HARNESS_ENVIRONMENT_NAME)).toEqual({
    name: HARNESS_ENVIRONMENT_NAME,
    kind: "paired",
    health: expect.objectContaining({
      healthy: true,
      reachable: true,
      orcaVersion: PINNED_VERSION,
      comparedWithPinnedRelease: "same",
      missingCapabilities: [],
    }),
  });
}

beforeAll(() => assertInsideRunner());

afterAll(async () => {
  await removeCreatedWorktrees();
});

describe("over stdio from the real entry point, at the observe tier", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "observe" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("lists every tool with its annotations and schemas", async () => {
    await expectBothToolsListed(server.client);
  });

  it("reports the harness healthy at the pinned release and local unreachable", async () => {
    const { targets } = await call<{ targets: TargetItem[] }>(server.client, "orca_targets");

    expect(targets.map((target) => target.name)).toEqual(["local", HARNESS_ENVIRONMENT_NAME]);
    expectHealthyHarness(targets);
    expect(targets[0]?.health).toMatchObject({ healthy: false, reachable: false });
  });

  it("lists a worktree the test created", async () => {
    const created = await createWorktree();

    const worktrees = await harnessWorktrees(server.client);

    expect(worktrees.find((row) => row.untrusted.worktreeId === created.id)).toMatchObject({
      target: HARNESS_ENVIRONMENT_NAME,
      untrusted: { title: created.name, branch: expect.stringContaining(created.name) },
    });
  });

  it("writes a decision and an outcome per backend call, with the tool's name and no secret", async () => {
    await auditRecordsAfter(data.path, "orca_worktree_list", 1);
    // Each page of the listing is its own call: wait for every call's outcome, not just the first.
    const records = await settledAuditRecords(data.path);

    const toolRecords = records.filter((record) => record.tool === "orca_worktree_list");
    const callIds = new Set(toolRecords.map((record) => record.callId));
    for (const callId of callIds) {
      const events = toolRecords
        .filter((record) => record.callId === callId)
        .map((record) => record.event);
      expect(events).toEqual(["decision", "outcome"]);
    }
    expect(toolRecords.every((record) => record.operation === "cli:worktree ps")).toBe(true);
    // A boolean only: a failed string assertion would print the audit text, secrets and all.
    expect(/orca:\/\/|pairing-code|pairingCode/.test(auditText(data.path))).toBe(false);
  });
});

describe("over HTTP with a bearer token on loopback", () => {
  const token = randomBearerToken();
  let data: DataDirectory;
  let http: HttpServer;
  let connection: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    http = await startHttpServer(serverVariables(data.path, { MCP_HTTP_BEARER_TOKEN: token }));
    connection = await connectHttpClient(http.url, token);
  });

  afterAll(async () => {
    await connection.close();
    await http.stop();
    data.remove();
  });

  it("lists every tool with its annotations and schemas", async () => {
    await expectBothToolsListed(connection.client);
  });

  it("reports the harness healthy and has no local target", async () => {
    const { targets } = await call<{ targets: TargetItem[] }>(connection.client, "orca_targets");

    expect(targets.map((target) => target.name)).toEqual([HARNESS_ENVIRONMENT_NAME]);
    expectHealthyHarness(targets);
  });

  it("lists a worktree the test created", async () => {
    const created = await createWorktree();

    const worktrees = await harnessWorktrees(connection.client);

    expect(worktrees.some((row) => row.untrusted.worktreeId === created.id)).toBe(true);
  });

  it("refuses a wrong token", async () => {
    const response = await fetch(http.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${randomBearerToken()}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });

    expect(response.status).toBe(401);
  });

  it("keeps the token out of the audit log", async () => {
    await auditRecordsAfter(data.path, "orca_worktree_list", 1);

    expect((await settledAuditText(data.path)).includes(token)).toBe(false);
  });
});

describe("with ORCA_MCP_TARGETS naming another target", () => {
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TARGETS: "local" }));
  });

  afterAll(async () => {
    await server.close();
    data.remove();
  });

  it("does not list the harness", async () => {
    const result = await server.client.callTool({
      name: "orca_targets",
      arguments: { checkHealth: false },
    });

    expect(result.structuredContent).toEqual({
      targets: [{ name: "local", kind: "local" }],
      pinnedOrcaVersion: PINNED_VERSION,
    });
  });

  it("answers unknown target when the harness is named, listing only what the client may use", async () => {
    const error = await callError(server.client, "orca_worktree_list", {
      target: HARNESS_ENVIRONMENT_NAME,
    });

    expect(error).toEqual({
      code: "unknown_target",
      message: "Unknown target. Targets available to this client: local.",
    });
  });
});
