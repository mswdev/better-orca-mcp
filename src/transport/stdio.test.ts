import { PassThrough } from "node:stream";
import {
  InMemoryServerEventBus,
  InMemoryTransport,
  type Transport,
} from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../config/env.js";
import { buildServer } from "../server.js";
import { pairedTarget } from "../test-support/gate/gate-fakes.js";
import {
  buildJournalWorld,
  everyStreamReadLookup,
  OBSERVER,
} from "../test-support/gate/stream-fakes.js";
import { FakeShutdownProcess } from "../test-support/processes/fake-shutdown-process.js";
import { closeInOrder, closingAlso, installShutdownHandlers } from "./lifecycle.js";
import { type StdioTransportOptions, startStdioTransport } from "./stdio.js";

const silent = pino({ level: "silent" });

/** The transport's options over the given connection, with a server that has no gate. */
function optionsOver(connection: Transport): StdioTransportOptions {
  const dependencies = {
    env: loadEnv({ variables: {} }),
    logger: silent,
    changes: { resourceUpdated: () => undefined, resourcesChanged: () => undefined },
  };
  return {
    serverTier: "full",
    createServer: (caller) => buildServer(dependencies, caller),
    bus: new InMemoryServerEventBus(),
    logger: silent,
    connection,
  };
}

/** A stdio connection over in-memory streams: the client writes to `stdin`. */
function pipedConnection() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  return { stdin, stdout, connection: new StdioServerTransport(stdin, stdout) };
}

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

describe("startStdioTransport: the client leaving", () => {
  it("resolves clientGone once the client closes stdin", async () => {
    const piped = pipedConnection();
    const handle = startStdioTransport(optionsOver(piped.connection));

    piped.stdin.end();

    await expect(handle.clientGone).resolves.toBeUndefined();
    await handle.close();
  });

  it("resolves clientGone when stdin had ended before the transport started", async () => {
    const piped = pipedConnection();
    piped.stdin.end();
    piped.stdin.resume();
    await new Promise((resolve) => piped.stdin.once("end", resolve));

    const handle = startStdioTransport(optionsOver(piped.connection));

    await expect(handle.clientGone).resolves.toBeUndefined();
    await handle.close();
  });

  it("closes the journal, then the native backend, then the audit log, and exits, when stdin ends while a target is watched", async () => {
    const world = buildJournalWorld({ lookup: everyStreamReadLookup() });
    await world.journal.readAgentStatus({ caller: OBSERVER, targets: [pairedTarget("alpha")] });
    const order: string[] = [];
    const piped = pipedConnection();
    const target = new FakeShutdownProcess();
    const composition = () =>
      closeInOrder({
        stopUpdates: () => order.push("updates"),
        journal: {
          close: async () => {
            await world.journal.close();
            const open = world.backend.streams.filter((stream) => !stream.isClosed());
            order.push(`journal closed, ${open.length} streams open`);
          },
        },
        native: { closeAll: async () => void order.push("native closed") },
        audit: { close: async () => void order.push("audit closed") },
      });
    const handle = startStdioTransport(optionsOver(piped.connection));
    installShutdownHandlers(closingAlso(handle, composition), silent, target);
    expect(world.backend.streams.filter((stream) => !stream.isClosed())).toHaveLength(3);

    piped.stdin.end();
    const code = await target.exited;

    expect(code).toBe(0);
    expect(order).toEqual([
      "updates",
      "journal closed, 0 streams open",
      "native closed",
      "audit closed",
    ]);
    const ends = world.audit.events.filter(
      (event) => event.kind === "subscription" && event.phase === "ended",
    );
    expect(ends).toHaveLength(3);
  });
});
