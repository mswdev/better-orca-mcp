import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "./backend/_shared/answer-turns.js";
import { loadEnv } from "./config/env.js";
import { buildServer, createSdkLogger, SERVER_NAME, type ServerDependencies } from "./server.js";
import { SERVER_VERSION } from "./version.js";

const unused = async () => {
  throw new Error("building a server must not call this");
};

/** A logger that keeps every line it writes, at every level. */
function capturingLogger() {
  const lines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: "trace" },
    { write: (line: string) => lines.push(JSON.parse(line)) },
  );
  return { logger, lines };
}

/** Dependencies without a gate or a target registry, as the server runs today. */
function dependenciesWithoutOrca(): ServerDependencies {
  return {
    env: loadEnv({ variables: {} }),
    logger: pino({ level: "silent" }),
    changes: { resourceUpdated: () => undefined, resourcesChanged: () => undefined },
  };
}

const STDIO_CALLER = {
  auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
  mode: "stdio",
  era: "legacy",
} as const;

/** Connects a 2025-era client to a server over an in-memory pair. */
async function connect(server: McpServer): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

describe("buildServer", () => {
  it("names the server and its version", async () => {
    const client = await connect(buildServer(dependenciesWithoutOrca(), STDIO_CALLER));

    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: SERVER_VERSION });
  });

  it("offers no tools, resources or prompts without a gate and a target registry", async () => {
    const calls: string[] = [];
    const record = () => calls.push("registered");

    const server = buildServer(dependenciesWithoutOrca(), STDIO_CALLER, {
      tools: [record],
      resources: [record],
      prompts: [record],
    });
    const client = await connect(server);

    expect(calls).toEqual([]);
    expect((await client.listTools()).tools).toEqual([]);
    expect((await client.listResources()).resources).toEqual([]);
    expect((await client.listPrompts()).prompts).toEqual([]);
  });

  it.each([
    [
      "a gate",
      {
        gate: {
          turns: new AnswerTurns(),
          authorize: unused,
          execute: unused,
          openServerSubscription: unused,
          authorizeStreamRead: unused,
          recordStreamRead: unused,
          readPage: unused,
        },
      },
    ],
    ["a target registry", { targets: { list: unused, get: unused } }],
  ])("offers nothing with only %s", (_label, partial) => {
    const calls: string[] = [];

    buildServer({ ...dependenciesWithoutOrca(), ...partial }, STDIO_CALLER, {
      tools: [() => calls.push("tool")],
    });

    expect(calls).toEqual([]);
  });

  it("passes the dependencies and the caller to every registry", () => {
    const gate = {
      turns: new AnswerTurns(),
      authorize: unused,
      execute: unused,
      openServerSubscription: unused,
      authorizeStreamRead: unused,
      recordStreamRead: unused,
      readPage: unused,
    };
    const targets = { list: unused, get: unused };
    const dependencies = { ...dependenciesWithoutOrca(), gate, targets };
    const received: Record<string, unknown>[] = [];
    const record = (_server: McpServer, given: object) => received.push({ ...given });

    buildServer(dependencies, STDIO_CALLER, {
      tools: [record],
      resources: [record],
      prompts: [record],
    });

    const expected = { ...dependencies, ...STDIO_CALLER };
    expect(received).toEqual([expected, expected, expected]);
  });

  it.each([
    ["modern", true],
    ["legacy", false],
  ] as const)("on the %s era offers per-resource subscriptions: %s", (era, isSubscribable) => {
    const server = buildServer(dependenciesWithoutOrca(), { ...STDIO_CALLER, era });

    expect(server.server.getCapabilities().resources?.subscribe).toBe(isSubscribable);
  });
});

describe("createSdkLogger", () => {
  it("writes the SDK's debug and warning output to the server's logger", () => {
    const { logger, lines } = capturingLogger();
    const sdkLogger = createSdkLogger(logger);

    sdkLogger.debug?.("listen stream %s opened", "s1");
    sdkLogger.warn?.("dropped", 2, "events");

    expect(lines).toMatchObject([
      { level: 20, component: "mcp-sdk", msg: "listen stream s1 opened" },
      { level: 40, component: "mcp-sdk", msg: "dropped 2 events" },
    ]);
  });
});
