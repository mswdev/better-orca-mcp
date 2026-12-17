/**
 * Container integration tests for the served resources, through the real entry point and a real
 * MCP client over stdio and over HTTP. They run only inside the harness runner container, which
 * is paired with the harness server as `harness` and has no Orca runtime of its own (so `local`
 * is unreachable).
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getRpcCatalog } from "../catalog/_shared/rpc-catalog.js";
import { loadOrcaPin } from "../config/orca-pin.js";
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
  startHttpServer,
} from "../test-support/server/server-process.js";

const PINNED_VERSION = loadOrcaPin().version;
const TARGETS_URI = "orca://targets";
const DOCTOR_URI = "orca://doctor";
const CATALOG_URI = "orca://catalog/cli";
const RPC_CATALOG_URI = "orca://catalog/rpc";
/** The name the audit log records for orca://doctor's calls. */
const DOCTOR_NAME = "orca-doctor";
/** The harness server's host name: the address the runner's pairing points at. */
const HARNESS_ADDRESS = "orca-server";

/** A resource's body and its text, as the client received them. */
async function readResource(client: Client, uri: string) {
  const { contents } = await client.readResource({ uri });
  expect(contents).toHaveLength(1);
  const [content] = contents;
  expect(content).toMatchObject({ uri, mimeType: "application/json" });
  const text = content !== undefined && "text" in content ? content.text : "{}";
  return { body: JSON.parse(text) as Record<string, unknown>, text };
}

/** Every resource is listed: the live ones too, as the harness target is a paired one. */
async function expectEveryResourceListed(client: Client): Promise<void> {
  const { resources } = await client.listResources();
  expect(resources.map((resource) => resource.uri)).toEqual([
    TARGETS_URI,
    DOCTOR_URI,
    CATALOG_URI,
    RPC_CATALOG_URI,
    "orca://agents/status",
    "orca://notifications",
  ]);
}

/** Text that must never be in a doctor report: paths of this server and the target's address. */
function expectNothingIdentifying(text: string, dataDirectory: string): void {
  // Booleans only: a failed string assertion would print the text.
  expect(text.includes(dataDirectory)).toBe(false);
  expect(text.includes(process.env.HOME ?? "/home/node")).toBe(false);
  expect(text.includes(process.env.ORCA_USER_DATA_PATH ?? "/data/orca")).toBe(false);
  expect(text.includes(HARNESS_ADDRESS)).toBe(false);
  expect(/orca:\/\/|pairing-code|pairingCode|Bearer/.test(text)).toBe(false);
}

beforeAll(() => assertInsideRunner());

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

  it("lists every resource", async () => {
    await expectEveryResourceListed(server.client);
  });

  it("orca://catalog/cli lists the pinned release's commands with their classes", async () => {
    const { body } = await readResource(server.client, CATALOG_URI);

    expect(body).toMatchObject({ orcaRelease: PINNED_VERSION });
    expect((body as { commands: unknown[] }).commands).toContainEqual(
      expect.objectContaining({ operation: "cli:worktree list", operationClass: "read" }),
    );
  });

  it("orca://catalog/rpc lists every runtime method by class", async () => {
    const { body } = await readResource(server.client, RPC_CATALOG_URI);

    const { methodsByClass } = body as { methodsByClass: Record<string, string[]> };
    expect(body).toMatchObject({ orcaRelease: PINNED_VERSION });
    expect(body).not.toHaveProperty("omittedCount");
    expect(methodsByClass.read).toContain("git.diff");
    expect(Object.values(methodsByClass).flat()).toHaveLength(getRpcCatalog().methods.length);
  });

  it("orca://targets gives what orca_targets gives: harness healthy, local unreachable", async () => {
    const { body } = await readResource(server.client, TARGETS_URI);
    const tool = await server.client.callTool({ name: "orca_targets", arguments: {} });

    expect(body).toEqual(tool.structuredContent);
    expect(body).toMatchObject({
      targets: [
        { name: "local", kind: "local", health: { healthy: false, reachable: false } },
        {
          name: HARNESS_ENVIRONMENT_NAME,
          kind: "paired",
          health: { healthy: true, orcaVersion: PINNED_VERSION },
        },
      ],
      pinnedOrcaVersion: PINNED_VERSION,
    });
  });

  it("orca://doctor reports the pinned CLI, a private data directory and each target in words", async () => {
    const { body, text } = await readResource(server.client, DOCTOR_URI);

    expect(body).toMatchObject({
      server: { transport: "stdio", serverTier: "observe", callerTier: "observe" },
      orcaCli: { found: true, version: PINNED_VERSION, comparedWithPin: "same" },
      // The pinned CLI's own command list, read with agent-context, is the pinned catalog's.
      installedCli: { compared: true, unavailable: 0, installedOnly: 0, droppedNames: 0 },
      dataDirectory: { configured: true, ok: true },
      targets: [
        {
          name: "local",
          healthy: false,
          problem: {
            code: "target_unreachable",
            words: expect.stringMatching(/could not be reached/),
          },
        },
        {
          name: HARNESS_ENVIRONMENT_NAME,
          healthy: true,
          orcaVersion: PINNED_VERSION,
          comparedWithPinnedRelease: "same",
          missingCapabilities: [],
        },
      ],
    });
    expectNothingIdentifying(text, data.path);
  });

  it("audits each status call as the resource that made it, with no secret", async () => {
    const records = await auditRecordsAfter(data.path, DOCTOR_NAME, 2);

    const doctorRecords = records.filter((record) => record.tool === DOCTOR_NAME);
    const callIds = new Set(doctorRecords.map((record) => record.callId));
    for (const callId of callIds) {
      const events = doctorRecords.filter((record) => record.callId === callId).map((r) => r.event);
      expect(events).toEqual(["decision", "outcome"]);
    }
    expect(doctorRecords.every((record) => record.operation === "cli:status")).toBe(true);
    expect(doctorRecords.every((record) => record.origin === "resource")).toBe(true);
    expect(/orca:\/\/|pairing-code|pairingCode/.test(auditText(data.path))).toBe(false);
  });
});

describe("over HTTP with a bearer token, allowed only the harness", () => {
  let data: DataDirectory;
  let server: HttpServer;
  let connection: ServerConnection;

  beforeAll(async () => {
    data = freshDataDirectory();
    const token = randomBearerToken();
    server = await startHttpServer(
      serverVariables(data.path, {
        MCP_HTTP_BEARER_TOKEN: token,
        ORCA_MCP_TARGETS: HARNESS_ENVIRONMENT_NAME,
      }),
    );
    connection = await connectHttpClient(server.url, token);
  });

  afterAll(async () => {
    await connection.close();
    await server.stop();
    data.remove();
  });

  it("lists every resource", async () => {
    await expectEveryResourceListed(connection.client);
  });

  it("orca://targets never shows the target outside the allow-list", async () => {
    const { body } = await readResource(connection.client, TARGETS_URI);

    expect(body.targets).toEqual([
      expect.objectContaining({
        name: HARNESS_ENVIRONMENT_NAME,
        health: expect.objectContaining({ healthy: true }),
      }),
    ]);
  });

  it("orca://doctor reports the HTTP transport and only the allowed target", async () => {
    const { body, text } = await readResource(connection.client, DOCTOR_URI);

    expect(body).toMatchObject({
      server: { transport: "http", serverTier: "full" },
      orcaCli: { comparedWithPin: "same" },
      targets: [{ name: HARNESS_ENVIRONMENT_NAME, healthy: true }],
    });
    expect((body.targets as unknown[]).length).toBe(1);
    expectNothingIdentifying(text, data.path);
  });
});
