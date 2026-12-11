import { InMemoryServerEventBus, InMemoryTransport } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/env.js";
import { buildServer } from "../server.js";
import { startStdioTransport } from "./stdio.js";

// The protocol behaviour of the stdio transport is tested end to end in `protocol.test.ts`.
describe("startStdioTransport", () => {
  it("logs an error on the connection as a warning", async () => {
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "trace" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const dependencies = {
      env: loadEnv({ variables: {} }),
      logger,
      changes: { resourceUpdated: () => undefined, resourcesChanged: () => undefined },
    };
    const [, serverSide] = InMemoryTransport.createLinkedPair();
    const handle = startStdioTransport({
      serverTier: "full",
      createServer: (caller) => buildServer(dependencies, caller),
      bus: new InMemoryServerEventBus(),
      logger,
      connection: serverSide,
    });

    serverSide.onerror?.(new Error("pipe broke"));
    await handle.close();

    expect(lines).toMatchObject([
      { level: 40, msg: "MCP stdio error", err: { message: "pipe broke" } },
    ]);
  });
});
