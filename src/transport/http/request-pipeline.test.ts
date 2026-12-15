import { once } from "node:events";
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthContext } from "../../policy/auth-context.js";
import { readAuthContext } from "../../policy/auth-context-transfer.js";
import type { AuthenticationResult, RequestAuthenticator } from "../authenticator.js";
import { HTTP_LIMITS } from "./http-limits.js";
import {
  createRequestListener,
  type McpRequestHandler,
  type RequestPipeline,
} from "./request-pipeline.js";
import { HttpRouteTable } from "./route-registry.js";

const ALLOWED_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
const CALLER: AuthContext = { scheme: "bearer", clientId: "bearer", tier: "full" };

/** One raw HTTP exchange's answer. */
interface RawResponse {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** A request as the test sends it. */
interface RawRequest {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: Record<string, string>;
}

/** An MCP handler that records the caller context of each request it serves. */
function recordingMcpHandler() {
  const callers: (AuthContext | undefined)[] = [];
  const handler: McpRequestHandler = async (incoming, response) => {
    callers.push(readAuthContext(incoming.auth?.extra, "full"));
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"served":true}');
  };
  return { handler, callers };
}

/** An authenticator that always answers the same. */
function fixedAuthenticator(result: AuthenticationResult): RequestAuthenticator {
  return { authenticate: async () => result };
}

const ACCEPTS = fixedAuthenticator({ authenticated: true, auth: CALLER });
const REFUSES = fixedAuthenticator({
  authenticated: false,
  challenge: {
    status: 401,
    wwwAuthenticate: 'Bearer realm="test"',
    message: "Authentication required",
  },
});

let server: Server | undefined;

afterEach(async () => {
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
});

/** Serves the pipeline on a free loopback port. */
async function serve(overrides: Partial<RequestPipeline> = {}) {
  const mcp = recordingMcpHandler();
  const lines: Record<string, unknown>[] = [];
  const pipeline: RequestPipeline = {
    allowedHosts: ALLOWED_HOSTS,
    routes: new HttpRouteTable(),
    authenticators: [ACCEPTS],
    mcp: mcp.handler,
    logger: pino({ level: "trace" }, { write: (line: string) => lines.push(JSON.parse(line)) }),
    limits: HTTP_LIMITS,
    ...overrides,
  };
  server = createServer(createRequestListener(pipeline));
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { port, callers: mcp.callers, lines };
}

/** Sends one request with exactly the headers given; `Host` is set only when the test sets it. */
async function send(port: number, raw: RawRequest): Promise<RawResponse> {
  const outgoing = request({
    host: "127.0.0.1",
    port,
    method: raw.method ?? "POST",
    path: raw.path ?? "/mcp",
    headers: raw.headers,
    setHost: false,
  });
  outgoing.end("{}");
  const [incoming] = (await once(outgoing, "response")) as [IncomingMessage];
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) {
    chunks.push(chunk as Buffer);
  }
  const body = Buffer.concat(chunks).toString();
  return { status: incoming.statusCode ?? 0, headers: incoming.headers, body };
}

const LOCAL = { host: "localhost:3000" };

describe("createRequestListener", () => {
  it("passes an authenticated POST /mcp to the MCP handler with the caller's context", async () => {
    const { port, callers, lines } = await serve();

    const response = await send(port, { headers: LOCAL });

    expect(response.status).toBe(200);
    expect(callers).toEqual([CALLER]);
    expect(lines).toMatchObject([{ level: 20, scheme: "bearer", clientId: "bearer" }]);
  });

  it("serves /mcp with a query string", async () => {
    const { port, callers } = await serve();

    const response = await send(port, { path: "/mcp?trace=1", headers: LOCAL });

    expect(response.status).toBe(200);
    expect(callers).toHaveLength(1);
  });

  it.each([
    ["/mcp", "POST"],
    ["/.well-known/test", "GET"],
    ["/elsewhere", "GET"],
  ])("refuses a disallowed Host on %s before anything else", async (path, method) => {
    const routes = new HttpRouteTable();
    routes.register({
      method: "GET",
      path: "/.well-known/test",
      handler: async (_req, res) => void res.end("route"),
    });
    const { port, callers } = await serve({ routes });

    const response = await send(port, { method, path, headers: { host: "attacker.example.com" } });

    expect(response.status).toBe(403);
    expect(JSON.parse(response.body).error.message).toMatch(/MCP_HTTP_ALLOWED_HOSTS/);
    expect(callers).toEqual([]);
  });

  it("serves a registered route without authentication", async () => {
    const routes = new HttpRouteTable();
    routes.register({
      method: "GET",
      path: "/.well-known/test",
      handler: async (_incoming, response) => void response.end("route answered"),
    });
    const { port, callers } = await serve({ routes, authenticators: [REFUSES] });

    const response = await send(port, { method: "GET", path: "/.well-known/test", headers: LOCAL });

    expect(response).toMatchObject({ status: 200, body: "route answered" });
    expect(callers).toEqual([]);
  });

  it("answers 404 for any other path", async () => {
    const { port } = await serve();

    const response = await send(port, { path: "/mcp/", headers: LOCAL });

    expect(response.status).toBe(404);
  });

  it.each(["GET", "DELETE", "PUT"])("answers %s /mcp with 405 naming POST", async (method) => {
    const { port, callers } = await serve();

    const response = await send(port, { method, headers: LOCAL });

    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe("POST");
    expect(callers).toEqual([]);
  });

  it("refuses a browser Origin from another site", async () => {
    const { port, callers } = await serve();

    const response = await send(port, {
      headers: { ...LOCAL, origin: "https://attacker.example.com" },
    });

    expect(response.status).toBe(403);
    expect(callers).toEqual([]);
  });

  it("serves a browser Origin on an allowed host", async () => {
    const { port } = await serve();

    const response = await send(port, { headers: { ...LOCAL, origin: "http://localhost:5173" } });

    expect(response.status).toBe(200);
  });

  it("answers an authentication challenge and never reaches the MCP handler", async () => {
    const { port, callers, lines } = await serve({ authenticators: [REFUSES] });

    const response = await send(port, { headers: LOCAL });

    expect(response.status).toBe(401);
    expect(response.headers["www-authenticate"]).toBe('Bearer realm="test"');
    expect(callers).toEqual([]);
    expect(lines).toMatchObject([{ level: 30, status: 401 }]);
  });

  it("answers 500 and logs when a handler fails", async () => {
    const failing: McpRequestHandler = async () => {
      throw new Error("handler broke");
    };
    const { port, lines } = await serve({ mcp: failing });

    const response = await send(port, { headers: LOCAL });

    expect(response.status).toBe(500);
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      { msg: "HTTP request failed" },
    ]);
  });

  it("ends a response that fails after it started", async () => {
    const failing: McpRequestHandler = async (_incoming, response) => {
      response.writeHead(200);
      response.write("partial");
      throw new Error("stream broke");
    };
    const { port } = await serve({ mcp: failing });

    const response = await send(port, { headers: LOCAL });

    expect(response).toMatchObject({ status: 200, body: "partial" });
  });

  it("treats a request with no method or target as a request for / (404)", async () => {
    const pipeline = {
      allowedHosts: ALLOWED_HOSTS,
      routes: new HttpRouteTable(),
      authenticators: [ACCEPTS],
      mcp: recordingMcpHandler().handler,
      logger: pino({ level: "silent" }),
      limits: HTTP_LIMITS,
    };
    const written: number[] = [];
    const response = {
      headersSent: false,
      writeHead: (status: number) => written.push(status),
      end: () => undefined,
    } as unknown as ServerResponse;
    const incoming = { headers: { host: "localhost" } } as IncomingMessage;

    createRequestListener(pipeline)(incoming, response);
    await new Promise((resolve) => setImmediate(resolve));

    expect(written).toEqual([404]);
  });
});
