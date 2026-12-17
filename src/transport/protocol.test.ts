/**
 * End-to-end protocol tests: a real MCP client talks to each transport in each protocol era.
 * Both transports share the test-only server below, so the same assertions run against each.
 */

import {
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { type Logger, pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import * as z from "zod";
import { BearerAuthenticator } from "../auth/bearer.js";
import { UnauthenticatedAuthenticator } from "../auth/unauthenticated.js";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import { loadEnv } from "../config/env.js";
import type { Tier } from "../policy/tier.js";
import type { ResourceRegistration } from "../resources/registry.js";
import { buildServer, type CallerServerFactory, type ProtocolEra } from "../server.js";
import type { ToolRegistration } from "../tools/registry.js";
import type { RequestAuthenticator } from "./authenticator.js";
import { HTTP_LIMITS, type HttpLimits } from "./http/http-limits.js";
import { startHttpTransport } from "./http/http-transport.js";
import { HttpRouteTable } from "./http/route-registry.js";
import { createServerEvents, type ServerEvents } from "./server-events.js";
import { startStdioTransport } from "./stdio.js";

/** Obviously fake, and as long as the configuration requires. */
const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";
const TEST_RESOURCE_URI = "test://resource";
const OTHER_RESOURCE_URI = "test://other";
const CLIENT_INFO = { name: "protocol-test-client", version: "0.0.0" };
const LOOPBACK = "127.0.0.1";
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** How each era's client is configured: pinned to `2026-07-28`, or the 2025 `initialize` handshake. */
const CLIENT_OPTIONS: Record<ProtocolEra, ClientOptions | undefined> = {
  modern: { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  legacy: undefined,
};
const ERAS: readonly ProtocolEra[] = ["modern", "legacy"];

const CallerSchema = z.object({
  scheme: z.string(),
  clientId: z.string(),
  tier: z.string(),
  mode: z.string(),
  presentedToken: z.string().nullable(),
});

/** Test only: answers with the caller's context exactly as a tool handler sees it. */
const registerWhoami: ToolRegistration = (server, dependencies) => {
  server.registerTool(
    "test_whoami",
    {
      description: "Test only: the caller's context",
      inputSchema: z.object({}),
      outputSchema: CallerSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (_args, context) => {
      const { scheme, clientId, tier } = dependencies.auth;
      const presentedToken = context.http?.authInfo?.token ?? null;
      const caller = { scheme, clientId, tier, mode: dependencies.mode, presentedToken };
      return {
        content: [{ type: "text", text: JSON.stringify(caller) }],
        structuredContent: caller,
      };
    },
  );
};

/** Test only: one resource that clients can subscribe to. */
const registerTestResource: ResourceRegistration = (server) => {
  server.registerResource(
    "test-resource",
    TEST_RESOURCE_URI,
    { description: "Test only" },
    async (uri) => ({
      contents: [{ uri: uri.href, text: "value" }],
    }),
  );
};

const unused = async () => {
  throw new Error("the protocol tests never reach Orca");
};

/** The process-wide parts, built as the entry point builds them, with the test-only server. */
function compose(logger: Logger = pino({ level: "silent" })) {
  const events = createServerEvents(logger);
  const dependencies = {
    env: loadEnv({ variables: {} }),
    logger,
    changes: events.publisher,
    gate: {
      turns: new AnswerTurns(),
      authorize: unused,
      execute: unused,
      openServerSubscription: unused,
      authorizeStreamRead: unused,
      recordStreamRead: unused,
      readPage: unused,
    },
    targets: { list: unused, get: unused },
  };
  const createServer: CallerServerFactory = (caller) =>
    buildServer(dependencies, caller, {
      tools: [registerWhoami],
      resources: [registerTestResource],
    });
  return { events, createServer, logger };
}

/** Request limits short enough to outlive in a test; connections stay at the real cap. */
const SHORT_LIMITS: HttpLimits = {
  ...HTTP_LIMITS,
  headersTimeoutMs: 300,
  requestTimeoutMs: 600,
  checkIntervalMs: 50,
};

/** Three times the longest request limit above. */
const OUTLIVED_LIMITS_MS = 3 * SHORT_LIMITS.requestTimeoutMs;

/** pino's level number for `warn`. */
const WARN_LEVEL = 40;

/** A trace-level logger that parses every line it writes into the array given. */
function capturingLogger(lines: Record<string, unknown>[]): Logger {
  return pino({ level: "trace" }, { write: (line: string) => lines.push(JSON.parse(line)) });
}

/** Everything a test opened, closed after it. */
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** Calls the whoami tool and returns its structured result. */
async function whoami(client: Client) {
  const result = await client.callTool({ name: "test_whoami", arguments: {} });
  return result.structuredContent;
}

/** Waits until a condition holds, polling briefly; notifications arrive asynchronously. */
async function eventually(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100 && !condition(); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Starts stdio over an in-memory pair and connects a client of the given era. */
async function connectStdio(
  era: ProtocolEra,
  composition: ReturnType<typeof compose>,
  serverTier: Tier = "full",
) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = startStdioTransport({
    serverTier,
    createServer: composition.createServer,
    bus: composition.events.bus,
    logger: composition.logger,
    connection: serverSide,
  });
  const client = new Client(CLIENT_INFO, CLIENT_OPTIONS[era]);
  await client.connect(clientSide);
  cleanups.push(async () => {
    await client.close();
    await handle.close();
  });
  return { client, handle };
}

/** What an HTTP test server is started with. */
interface HttpSetup {
  readonly authenticators?: readonly RequestAuthenticator[];
  readonly serverTier?: Tier;
  readonly logger?: Logger;
  readonly limits?: HttpLimits;
}

/** Starts the HTTP transport on a free loopback port. */
async function startHttp(setup: HttpSetup = {}) {
  const serverTier = setup.serverTier ?? "full";
  const composition = compose(setup.logger);
  const handle = await startHttpTransport({
    host: LOOPBACK,
    port: 0,
    allowedHosts: LOOPBACK_HOSTS,
    authenticators: setup.authenticators ?? [new BearerAuthenticator(FAKE_TOKEN, serverTier)],
    routes: new HttpRouteTable(),
    bus: composition.events.bus,
    serverTier,
    createServer: composition.createServer,
    logger: composition.logger,
    ...(setup.limits === undefined ? {} : { limits: setup.limits }),
  });
  cleanups.push(() => handle.close());
  const url = new URL(`http://${LOOPBACK}:${handle.port}/mcp`);
  return { handle, url, events: composition.events };
}

/** Connects a client of the given era, presenting the given Authorization header if any. */
async function connectHttp(url: URL, era: ProtocolEra, authorization?: string): Promise<Client> {
  const headers: Record<string, string> = authorization === undefined ? {} : { authorization };
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
  const client = new Client(CLIENT_INFO, CLIENT_OPTIONS[era]);
  await client.connect(transport);
  cleanups.push(() => client.close());
  return client;
}

/** Opens a `subscriptions/listen` stream on the test resource and records its updates. */
async function listenForUpdates(client: Client) {
  const updates: string[] = [];
  client.setNotificationHandler("notifications/resources/updated", (notification) => {
    updates.push(notification.params.uri);
  });
  const subscription = await client.listen({ resourceSubscriptions: [TEST_RESOURCE_URI] });
  return { updates, subscription };
}

/** Publishes an update for another resource, then one for the test resource. */
function publishUpdates(events: ServerEvents): void {
  // The unsubscribed resource goes first, so an unfiltered stream would deliver it first.
  events.publisher.resourceUpdated(OTHER_RESOURCE_URI);
  events.publisher.resourceUpdated(TEST_RESOURCE_URI);
}

describe.each(ERAS)("stdio, %s era", (era) => {
  it("negotiates the era", async () => {
    const { client } = await connectStdio(era, compose());

    expect(client.getProtocolEra()).toBe(era);
  });

  it("lists the tools with their output schema", async () => {
    const { client } = await connectStdio(era, compose());

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["test_whoami"]);
    expect(tools[0]?.outputSchema).toMatchObject({ type: "object" });
  });

  it("gives tools the stdio caller at the server's tier", async () => {
    const { client } = await connectStdio(era, compose(), "observe");

    const caller = await whoami(client);

    expect(caller).toEqual({
      scheme: "stdio",
      clientId: "stdio",
      tier: "observe",
      mode: "stdio",
      presentedToken: null,
    });
  });
});

describe("stdio change delivery", () => {
  it("delivers a resource update on a 2026-07-28 listen stream, only for subscribed resources", async () => {
    const composition = compose();
    const { client } = await connectStdio("modern", composition);
    const { updates } = await listenForUpdates(client);

    publishUpdates(composition.events);
    await eventually(() => updates.length > 0);

    expect(updates).toEqual([TEST_RESOURCE_URI]);
  });

  it("delivers a resource list change to a 2025-era client, and to nothing else", async () => {
    const lines: Record<string, unknown>[] = [];
    const composition = compose(capturingLogger(lines));
    const { client } = await connectStdio("legacy", composition);
    let changes = 0;
    client.setNotificationHandler("notifications/resources/list_changed", () => {
      changes += 1;
    });

    composition.events.publisher.resourcesChanged();
    await eventually(() => changes > 0);

    expect(changes).toBe(1);
    expect(lines.filter((line) => line.level === WARN_LEVEL)).toEqual([]);
  });

  it("stops relaying to a connection once the client disconnects", async () => {
    const lines: Record<string, unknown>[] = [];
    const composition = compose(capturingLogger(lines));
    const { client } = await connectStdio("modern", composition);

    await client.close();
    composition.events.publisher.resourcesChanged();
    await new Promise((resolve) => setImmediate(resolve));

    expect(lines.filter((line) => line.level === WARN_LEVEL)).toEqual([]);
  });

  it("stops relaying when closed", async () => {
    const lines: Record<string, unknown>[] = [];
    const composition = compose(capturingLogger(lines));
    const { handle } = await connectStdio("modern", composition);

    await handle.close();
    composition.events.publisher.resourcesChanged();
    await new Promise((resolve) => setImmediate(resolve));

    expect(lines.filter((line) => line.level === WARN_LEVEL)).toEqual([]);
  });
});

describe.each(ERAS)("Streamable HTTP, %s era", (era) => {
  it("negotiates the era with a valid bearer token", async () => {
    const { url } = await startHttp();

    const client = await connectHttp(url, era, `Bearer ${FAKE_TOKEN}`);

    expect(client.getProtocolEra()).toBe(era);
  });

  it("lists the tools with their output schema", async () => {
    const { url } = await startHttp();
    const client = await connectHttp(url, era, `Bearer ${FAKE_TOKEN}`);

    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["test_whoami"]);
    expect(tools[0]?.outputSchema).toMatchObject({ type: "object" });
  });

  it("gives tools the bearer caller, and never the token", async () => {
    const { url } = await startHttp({ serverTier: "message" });
    const client = await connectHttp(url, era, `Bearer ${FAKE_TOKEN}`);

    const caller = await whoami(client);

    expect(caller).toEqual({
      scheme: "bearer",
      clientId: "bearer",
      tier: "message",
      mode: "http",
      presentedToken: "",
    });
  });

  it("refuses a client without a token", async () => {
    const { url } = await startHttp();

    await expect(connectHttp(url, era)).rejects.toThrow();
  });

  it("refuses a client with a wrong token", async () => {
    const { url } = await startHttp();

    await expect(connectHttp(url, era, "Bearer another-fake-token-0123456789")).rejects.toThrow();
  });

  it("gives tools scheme none when authentication is off", async () => {
    const { url } = await startHttp({ authenticators: [new UnauthenticatedAuthenticator("full")] });
    const client = await connectHttp(url, era);

    const caller = await whoami(client);

    expect(caller).toMatchObject({ scheme: "none", clientId: "unauthenticated", tier: "full" });
  });

  it("never raises a caller above the server's tier", async () => {
    const overreaching: RequestAuthenticator = {
      authenticate: async () => ({
        authenticated: true,
        auth: { scheme: "bearer", clientId: "bearer", tier: "full" },
      }),
    };
    const { url } = await startHttp({ authenticators: [overreaching], serverTier: "observe" });
    const client = await connectHttp(url, era);

    const caller = await whoami(client);

    expect(caller).toMatchObject({ tier: "observe" });
  });
});

describe("Streamable HTTP change delivery and shutdown", () => {
  it("delivers a resource update on a listen stream, only for subscribed resources", async () => {
    const { url, events } = await startHttp();
    const client = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    const { updates } = await listenForUpdates(client);

    publishUpdates(events);
    await eventually(() => updates.length > 0);

    expect(updates).toEqual([TEST_RESOURCE_URI]);
  });

  it("keeps a listen stream open, and delivering, past every request limit", async () => {
    const { url, events } = await startHttp({ limits: SHORT_LIMITS });
    const client = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    const { updates, subscription } = await listenForUpdates(client);
    let isClosed = false;
    void subscription.closed.then(() => {
      isClosed = true;
    });

    await new Promise((resolve) => setTimeout(resolve, OUTLIVED_LIMITS_MS));
    publishUpdates(events);
    await eventually(() => updates.length > 0);

    expect(isClosed).toBe(false);
    expect(updates).toEqual([TEST_RESOURCE_URI]);
  });

  it("refuses a listen stream past the server-wide cap, whoever asks", async () => {
    const { url } = await startHttp({ limits: { ...SHORT_LIMITS, maxListenStreams: 1 } });
    const first = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    const second = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    await listenForUpdates(first);

    await expect(listenForUpdates(second)).rejects.toThrow(/Subscription limit reached/);
  });

  it("ends open listen streams and stops listening when closed", async () => {
    const { url, handle } = await startHttp();
    const client = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    const { subscription } = await listenForUpdates(client);

    await handle.close();

    await expect(subscription.closed).resolves.toBeDefined();
    await expect(fetch(url, { method: "POST" })).rejects.toThrow();
  });

  it("closes once, however often it is asked", async () => {
    const { handle } = await startHttp();

    await Promise.all([handle.close(), handle.close()]);

    await expect(handle.close()).resolves.toBeUndefined();
  });
});

describe("Streamable HTTP logging", () => {
  it("never logs the bearer token, for a refused or a served request", async () => {
    const lines: string[] = [];
    const logger = pino({ level: "trace" }, { write: (line: string) => lines.push(line) });
    const { url } = await startHttp({ logger });

    await expect(connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}x`)).rejects.toThrow();
    const client = await connectHttp(url, "modern", `Bearer ${FAKE_TOKEN}`);
    await whoami(client);

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain(FAKE_TOKEN);
  });
});
