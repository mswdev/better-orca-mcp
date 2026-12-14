/**
 * Runtime methods on the `local` target, through the product path: this server over stdio, its
 * gate and its native backend, reaching a private `orca-ide serve` in the runner over that
 * runtime's own owner socket. A method that hands out pairing material is refused there too, and
 * the runtime's owner list of devices and unused access links is the same afterwards.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type LocalRuntime, startLocalRuntime } from "../../test-support/server/local-runtime.js";
import {
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type ServerConnection,
  serverVariables,
} from "../../test-support/server/server-process.js";

describe("runtime methods on local, over the runtime's own socket", () => {
  let runtime: LocalRuntime;
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    runtime = await startLocalRuntime();
    data = freshDataDirectory();
    server = await connectStdioServer(
      serverVariables(data.path, {
        ORCA_MCP_TIER: "full",
        ORCA_USER_DATA_PATH: runtime.userDataPath,
      }),
    );
  });

  afterAll(async () => {
    await server?.close();
    data?.remove();
    await runtime?.stop();
  });

  it("runs rpc:status.get on local, served by the native backend", async () => {
    const result = await callTool(server.client, "orca_run_read", {
      target: "local",
      operation: "rpc:status.get",
    });

    expect(result.isError).toBe(false);
    expect(result.structured).toMatchObject({
      target: "local",
      operation: "rpc:status.get",
      operationClass: "read",
      backend: "native",
    });
  });

  it("refuses rpc:pairing.createOffer on local, and no access link appears", async () => {
    const before = await deviceIds(runtime);

    const result = await callTool(server.client, "orca_run_write", {
      target: "local",
      operation: "rpc:pairing.createOffer",
      params: {},
    });

    expect(result.isError).toBe(true);
    expect(result.text).toContain("returns pairing material");
    expect(await deviceIds(runtime)).toEqual(before);
  });
});

/** What a tool answered: whether it failed, its structured content and its text. */
interface ToolAnswer {
  readonly isError: boolean;
  readonly structured: Record<string, unknown>;
  readonly text: string;
}

/** Calls a tool and keeps what it answered. */
async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolAnswer> {
  const result = await client.callTool({ name, arguments: args });
  return {
    isError: result.isError === true,
    structured: (result.structuredContent ?? {}) as Record<string, unknown>,
    text: JSON.stringify(result.content),
  };
}

/**
 * The ids of the runtime's paired devices and unused access links (`orca pair devices`, which
 * answers only on the owner socket), sorted. Ids only: nothing that signs a client in.
 */
async function deviceIds(runtime: LocalRuntime): Promise<string[]> {
  const envelope = (await runtime.ownerJson(["pair", "devices"])) as {
    result?: { devices?: { deviceId: string }[] };
  };
  return (envelope.result?.devices ?? []).map((device) => device.deviceId).sort();
}
