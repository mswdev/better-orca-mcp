import type { IncomingMessage, ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { BearerAuthenticator } from "../../auth/bearer.js";
import { readBoundedBody } from "../../auth/oauth/web/request-body.js";
import { loadEnv } from "../../config/env.js";
import { buildServer } from "../../server.js";
import { createServerEvents } from "../server-events.js";
import {
  HTTP_LIMITS,
  type HttpLimits,
  MAX_REQUEST_BODY_BYTES,
  serverOptionsFor,
} from "./http-limits.js";
import { startHttpTransport } from "./http-transport.js";
import { MAX_DRAINED_BODY_BYTES } from "./oversized-body.js";
import { HttpRouteTable } from "./route-registry.js";

/** Obviously fake, and as long as the configuration requires. */
const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";
const LOOPBACK = "127.0.0.1";

/**
 * Limits short enough to watch them act. The header, drain and request limits are far enough
 * apart that a close within one, slack included, cannot be the work of another.
 */
const SHORT_LIMITS: HttpLimits = {
  headersTimeoutMs: 300,
  requestTimeoutMs: 1_500,
  checkIntervalMs: 50,
  maxConnections: 2,
  maxListenStreams: 2,
  oversizedBodyDrainMs: 400,
};

/** How late past a limit a close may come: one check interval, and room for a busy machine. */
const CLOSE_SLACK_MS = SHORT_LIMITS.checkIntervalMs + 400;
/** How long a held stream is kept open in the test: past the longest limit, slack included. */
const HELD_STREAM_MS = SHORT_LIMITS.requestTimeoutMs + CLOSE_SLACK_MS;
/** Limits under which only an immediate close can come quickly: every timer is long. */
const LONG_LIMITS: HttpLimits = {
  ...SHORT_LIMITS,
  requestTimeoutMs: 20_000,
  oversizedBodyDrainMs: 10_000,
};
/** Well past an immediate close on a busy machine, and far below every limit of {@link LONG_LIMITS}. */
const IMMEDIATE_CLOSE_MS = 1_000;
/** Long enough for the server to accept a connection the client has opened. */
const ACCEPT_SETTLE_MS = 100;
/** A form body that is declared but never sent in full. */
const UNFINISHED_FORM =
  "POST /oauth/form HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-length: 100\r\n\r\n0123456789";
/** How many times the 413 test repeats in the suite; it was run 200 times while it was written. */
const OVERSIZED_REPEATS = 10;

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

/** A route that holds its answer open until the test releases it, as a long stream does. */
function heldStreamRoute() {
  let release: () => void = () => undefined;
  const handler = async (_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.write("started\n");
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    response.end("finished\n");
  };
  return { handler, release: () => release() };
}

/** Starts the transport with the given limits and the test routes, and returns its port. */
async function start(limits?: HttpLimits): Promise<{ port: number; release: () => void }> {
  const logger = pino({ level: "silent" });
  const events = createServerEvents(logger);
  const dependencies = { env: loadEnv({ variables: {} }), logger, changes: events.publisher };
  const routes = new HttpRouteTable();
  const held = heldStreamRoute();
  routes.register({ method: "GET", path: "/held", handler: held.handler });
  routes.register({
    method: "POST",
    path: "/oauth/form",
    handler: async (request, response) => {
      const body = await readBoundedBody(request);
      response.end(`read ${body?.length ?? 0} bytes`);
    },
  });
  const handle = await startHttpTransport({
    host: LOOPBACK,
    port: 0,
    allowedHosts: [LOOPBACK],
    authenticators: [new BearerAuthenticator(FAKE_TOKEN, "full")],
    routes,
    bus: events.bus,
    serverTier: "full",
    createServer: (caller) => buildServer(dependencies, caller),
    logger,
    ...(limits === undefined ? {} : { limits }),
  });
  closers.push(() => handle.close());
  return { port: handle.port, release: held.release };
}

/** What one raw connection received, how it ended and when, from its first write. */
interface RawExchange {
  readonly data: string;
  readonly errorCode?: string;
  readonly closedAfterMs: number;
}

/** Opens a raw connection, writes what is given, and resolves once the server closes it. */
function exchange(port: number, ...writes: (string | Buffer)[]): Promise<RawExchange> {
  return new Promise((resolve) => {
    const socket = connect(port, LOOPBACK);
    const startedAt = Date.now();
    let data = "";
    let errorCode: string | undefined;
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
    });
    socket.on("error", (error: NodeJS.ErrnoException) => {
      errorCode = error.code;
    });
    socket.on("close", () =>
      resolve({
        data,
        closedAfterMs: Date.now() - startedAt,
        ...(errorCode === undefined ? {} : { errorCode }),
      }),
    );
    for (const write of writes) {
      socket.write(write);
    }
  });
}

/** Opens a raw connection and waits until the server has had time to accept it. */
async function openIdle(port: number): Promise<Socket> {
  const socket = connect(port, LOOPBACK);
  closers.push(async () => void socket.destroy());
  await new Promise((resolve) => socket.once("connect", resolve));
  await new Promise((resolve) => setTimeout(resolve, ACCEPT_SETTLE_MS));
  return socket;
}

/** The headers of an authenticated `/mcp` post declaring a body of the given length. */
function mcpPostHeaders(contentLength: number): string {
  return [
    "POST /mcp HTTP/1.1",
    `host: ${LOOPBACK}`,
    `authorization: Bearer ${FAKE_TOKEN}`,
    "content-type: application/json",
    "accept: application/json, text/event-stream",
    `content-length: ${contentLength}`,
    "",
    "",
  ].join("\r\n");
}

describe("HTTP_LIMITS", () => {
  it("keeps room for calls beside every listen stream, and headers within the request limit", () => {
    expect(HTTP_LIMITS.maxConnections).toBeGreaterThan(HTTP_LIMITS.maxListenStreams);
    expect(HTTP_LIMITS.headersTimeoutMs).toBeLessThan(HTTP_LIMITS.requestTimeoutMs);
    expect(HTTP_LIMITS.oversizedBodyDrainMs).toBeLessThan(HTTP_LIMITS.requestTimeoutMs);
  });

  it("gives Node's server the header and request limits and the check interval", () => {
    expect(serverOptionsFor(HTTP_LIMITS)).toEqual({
      headersTimeout: HTTP_LIMITS.headersTimeoutMs,
      requestTimeout: HTTP_LIMITS.requestTimeoutMs,
      connectionsCheckingInterval: HTTP_LIMITS.checkIntervalMs,
    });
  });
});

describe("startHttpTransport: limits on what a client holds open", () => {
  it("closes a connection that sends half its headers within the header limit", async () => {
    const { port } = await start(SHORT_LIMITS);

    const result = await exchange(port, `POST /mcp HTTP/1.1\r\nhost: ${LOOPBACK}\r\n`);

    expect(result.data).toMatch(/^HTTP\/1\.1 408 /);
    expect(result.closedAfterMs).toBeGreaterThanOrEqual(SHORT_LIMITS.headersTimeoutMs);
    expect(result.closedAfterMs).toBeLessThan(SHORT_LIMITS.headersTimeoutMs + CLOSE_SLACK_MS);
  });

  it("closes a connection that sends nothing within the header limit", async () => {
    const { port } = await start(SHORT_LIMITS);

    const result = await exchange(port);

    expect(result.data).toMatch(/^HTTP\/1\.1 408 /);
    expect(result.closedAfterMs).toBeGreaterThanOrEqual(SHORT_LIMITS.headersTimeoutMs);
    expect(result.closedAfterMs).toBeLessThan(SHORT_LIMITS.headersTimeoutMs + CLOSE_SLACK_MS);
  });

  it("closes an OAuth form post whose body never ends within the request limit", async () => {
    const { port } = await start(SHORT_LIMITS);

    const result = await exchange(port, UNFINISHED_FORM);

    expect(result.data).toMatch(/^HTTP\/1\.1 408 /);
    expect(result.closedAfterMs).toBeGreaterThanOrEqual(SHORT_LIMITS.requestTimeoutMs);
    expect(result.closedAfterMs).toBeLessThan(SHORT_LIMITS.requestTimeoutMs + CLOSE_SLACK_MS);
  });

  it("keeps an answer open longer than every limit once its request has arrived", async () => {
    const { port, release } = await start(SHORT_LIMITS);
    const socket = await openIdle(port);
    let data = "";
    let isClosed = false;
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
    });
    socket.on("close", () => {
      isClosed = true;
    });

    socket.write(`GET /held HTTP/1.1\r\nhost: ${LOOPBACK}\r\n\r\n`);
    await new Promise((resolve) => setTimeout(resolve, HELD_STREAM_MS));
    const wasOpen = !isClosed;
    const finished = new Promise((resolve) => socket.on("data", resolve));
    release();
    await finished;

    expect(wasOpen).toBe(true);
    expect(data).toContain("started\n");
    expect(data).toContain("finished\n");
  });

  it("refuses connections over the cap while those under it still work", async () => {
    const { port } = await start(SHORT_LIMITS);
    const first = await openIdle(port);
    await openIdle(port);

    const refused = await exchange(port, `GET /mcp HTTP/1.1\r\nhost: ${LOOPBACK}\r\n\r\n`);
    const answer = new Promise<string>((resolve) =>
      first.once("data", (chunk) => resolve(chunk.toString("latin1"))),
    );
    first.write(`GET /mcp HTTP/1.1\r\nhost: ${LOOPBACK}\r\n\r\n`);

    expect(refused.data).toBe("");
    expect(await answer).toMatch(/^HTTP\/1\.1 405 /);
  });
});

describe("startHttpTransport: a body declared over the cap", () => {
  it("answers 413 to a client still sending its body, every time, and then closes", async () => {
    const { port } = await start();
    const body = Buffer.alloc(MAX_REQUEST_BODY_BYTES + 1, "x");

    for (let attempt = 0; attempt < OVERSIZED_REPEATS; attempt += 1) {
      const result = await exchange(port, mcpPostHeaders(body.length), body);

      expect(result.errorCode).toBeUndefined();
      expect(result.data).toMatch(/^HTTP\/1\.1 413 /);
      expect(result.data).toContain("Request body must not exceed 1048576 bytes");
    }
  });

  it("closes at once, after the 413, when the declared body is too long to read away", async () => {
    const { port } = await start(LONG_LIMITS);

    const result = await exchange(port, mcpPostHeaders(MAX_DRAINED_BODY_BYTES + 1));

    expect(result.data).toMatch(/^HTTP\/1\.1 413 /);
    expect(result.closedAfterMs).toBeLessThan(IMMEDIATE_CLOSE_MS);
  });

  it("stops reading a body that never ends after the drain time, and closes", async () => {
    const { port } = await start(SHORT_LIMITS);

    const result = await exchange(port, mcpPostHeaders(MAX_REQUEST_BODY_BYTES + 1), "partial");

    expect(result.data).toMatch(/^HTTP\/1\.1 413 /);
    expect(result.closedAfterMs).toBeGreaterThanOrEqual(SHORT_LIMITS.oversizedBodyDrainMs);
    expect(result.closedAfterMs).toBeLessThan(SHORT_LIMITS.requestTimeoutMs);
  });

  it("answers 401, not 413, to an unauthenticated client", async () => {
    const { port } = await start(SHORT_LIMITS);
    const headers = mcpPostHeaders(MAX_DRAINED_BODY_BYTES + 1).replace(
      `authorization: Bearer ${FAKE_TOKEN}\r\n`,
      "",
    );

    const result = await exchange(port, headers);

    expect(result.data).toMatch(/^HTTP\/1\.1 401 /);
  });
});
