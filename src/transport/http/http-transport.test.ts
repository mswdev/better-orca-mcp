import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Logger, pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { BearerAuthenticator } from "../../auth/bearer.js";
import { loadEnv } from "../../config/env.js";
import { buildServer } from "../../server.js";
import type { RequestAuthenticator } from "../authenticator.js";
import { createServerEvents } from "../server-events.js";
import { MAX_REQUEST_BODY_BYTES } from "./http-limits.js";
import { type HttpTransportOptions, startHttpTransport } from "./http-transport.js";
import { HttpRouteTable } from "./route-registry.js";

/** Obviously fake, and as long as the configuration requires. */
const FAKE_TOKEN = "fake-bearer-token-for-tests-0123456789";
const LOOPBACK = "127.0.0.1";
/** pino's level number for `warn`. */
const WARN_LEVEL = 40;

/** Headers of a `2026-07-28` `tools/list` request. */
const MODERN_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2026-07-28",
  "mcp-method": "tools/list",
};

/** A `2026-07-28` `tools/list` request body. */
const TOOLS_LIST_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/list",
  params: {
    _meta: {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": { name: "raw-test", version: "0.0.0" },
    },
  },
});

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

/** A trace-level logger that parses every line it writes into the array given. */
function capturingLogger(lines: Record<string, unknown>[]): Logger {
  return pino({ level: "trace" }, { write: (line: string) => lines.push(JSON.parse(line)) });
}

/** The transport's options, with the server as the entry point builds it today. */
function optionsWith(overrides: Partial<HttpTransportOptions> = {}): HttpTransportOptions {
  const logger = overrides.logger ?? pino({ level: "silent" });
  const events = createServerEvents(logger);
  const dependencies = { env: loadEnv({ variables: {} }), logger, changes: events.publisher };
  return {
    host: LOOPBACK,
    port: 0,
    allowedHosts: ["localhost", LOOPBACK],
    authenticators: [new BearerAuthenticator(FAKE_TOKEN, "full")],
    routes: new HttpRouteTable(),
    bus: events.bus,
    serverTier: "full",
    createServer: (caller) => buildServer(dependencies, caller),
    logger,
    ...overrides,
  };
}

/** Starts the transport and returns its `/mcp` URL. */
async function start(overrides: Partial<HttpTransportOptions> = {}): Promise<URL> {
  const handle = await startHttpTransport(optionsWith(overrides));
  closers.push(() => handle.close());
  return new URL(`http://${LOOPBACK}:${handle.port}/mcp`);
}

/** Posts a body to `/mcp` with the modern headers and the given Authorization header. */
function post(url: URL, body: string, authorization?: string): Promise<Response> {
  const headers =
    authorization === undefined ? MODERN_HEADERS : { ...MODERN_HEADERS, authorization };
  return fetch(url, { method: "POST", headers, body });
}

describe("startHttpTransport", () => {
  it("answers 401 with a Bearer challenge when no token is presented", async () => {
    const url = await start();

    const response = await post(url, TOOLS_LIST_BODY);

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe('Bearer realm="better-orca-mcp"');
  });

  it.each([
    ["a wrong token", "another-fake-token-for-tests-0123456789"],
    ["a token one character longer", `${FAKE_TOKEN}0`],
    ["a token with one character changed", `${FAKE_TOKEN.slice(0, -1)}X`],
  ])("answers %s with the same invalid-token challenge", async (_label, presented) => {
    const url = await start();

    const response = await post(url, TOOLS_LIST_BODY, `Bearer ${presented}`);

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toMatch(/error="invalid_token"/);
    expect(await response.json()).toMatchObject({ error: { message: "Invalid bearer token" } });
  });

  it("answers an empty tool list to the right token while no gate is configured", async () => {
    const url = await start();

    const response = await post(url, TOOLS_LIST_BODY, `Bearer ${FAKE_TOKEN}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 1, result: { tools: [] } });
  });

  it("refuses a body over the size cap with 413", async () => {
    const url = await start();

    const response = await post(
      url,
      "x".repeat(MAX_REQUEST_BODY_BYTES + 1),
      `Bearer ${FAKE_TOKEN}`,
    );

    expect(response.status).toBe(413);
  });

  it("answers malformed JSON with 400 and a parse error", async () => {
    const url = await start();

    const response = await post(url, "{not json", `Bearer ${FAKE_TOKEN}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: -32700 } });
  });

  it("builds no server when the caller context is invalid, and reports it", async () => {
    const lines: Record<string, unknown>[] = [];
    const invalid: RequestAuthenticator = {
      authenticate: async () => ({
        authenticated: true,
        auth: { scheme: "bearer", clientId: "", tier: "full" },
      }),
    };
    let built = 0;
    const url = await start({
      authenticators: [invalid],
      logger: capturingLogger(lines),
      createServer: () => {
        built += 1;
        throw new Error("must not be reached");
      },
    });

    const response = await post(url, TOOLS_LIST_BODY);

    expect(response.status).toBe(500);
    expect(built).toBe(0);
    expect(lines.filter((line) => line.level === WARN_LEVEL)).not.toEqual([]);
  });

  it("refuses to start without an authenticator", async () => {
    await expect(startHttpTransport(optionsWith({ authenticators: [] }))).rejects.toThrow(
      /at least one authenticator/,
    );
  });

  it("fails to start when the port is taken", async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, LOOPBACK, resolve));
    closers.push(() => new Promise((resolve) => blocker.close(() => resolve())));
    const port = (blocker.address() as AddressInfo).port;

    await expect(startHttpTransport(optionsWith({ port }))).rejects.toThrow(/EADDRINUSE/);
  });
});
