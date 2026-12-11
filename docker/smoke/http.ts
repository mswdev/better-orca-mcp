/**
 * Plain HTTP requests to the server's MCP endpoint, published on a loopback port of this host.
 * Built on `node:http` rather than `fetch`, because the checks need to choose the `Host` header.
 */
import { type IncomingHttpHeaders, type IncomingMessage, request } from "node:http";

/** No single request to a healthy server should take this long. */
const REQUEST_TIMEOUT_MS = 10_000;
/** A 2025-era revision the server answers statelessly, so no session is needed. */
const LEGACY_PROTOCOL_VERSION = "2025-11-25";
/** Server-sent events carry each JSON-RPC message on a `data:` line. */
const EVENT_DATA_PREFIX = "data:";
const LOOPBACK_ADDRESS = "127.0.0.1";

/** An HTTP answer, read whole. */
export interface HttpAnswer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** One request to the MCP endpoint. */
export interface McpRequest {
  /** Host port published for the container's 3000/tcp. */
  port: number;
  /** HTTP method; `POST` by default. */
  method?: string;
  /** `Host` header; `127.0.0.1:<port>` by default. */
  host?: string;
  /** JSON-RPC message to send as the body. */
  message?: unknown;
  /** Bearer token, or none for an anonymous request. */
  token?: string;
}

/**
 * The request headers: JSON in, JSON or server-sent events out, and the optional credential.
 *
 * @param mcpRequest - The request to send.
 * @returns The headers.
 */
function requestHeaders(mcpRequest: McpRequest): Record<string, string> {
  const headers: Record<string, string> = {
    host: mcpRequest.host ?? `${LOOPBACK_ADDRESS}:${mcpRequest.port}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (mcpRequest.token !== undefined) {
    headers.authorization = `Bearer ${mcpRequest.token}`;
  }
  return headers;
}

/**
 * Sends one request to `/mcp` over loopback.
 *
 * @param mcpRequest - Port, method, Host header, message and optional bearer token.
 * @returns The status, headers and body.
 * @throws Error when the connection fails or times out.
 */
export function sendMcp(mcpRequest: McpRequest): Promise<HttpAnswer> {
  const options = {
    host: LOOPBACK_ADDRESS,
    port: mcpRequest.port,
    path: "/mcp",
    method: mcpRequest.method ?? "POST",
    headers: requestHeaders(mcpRequest),
    timeout: REQUEST_TIMEOUT_MS,
  };
  return new Promise((resolve, reject) => {
    const outgoing = request(options, (incoming) => readAnswer(incoming).then(resolve, reject));
    outgoing.on("timeout", () => outgoing.destroy(new Error("request timed out")));
    outgoing.on("error", reject);
    outgoing.end(mcpRequest.message === undefined ? undefined : JSON.stringify(mcpRequest.message));
  });
}

/**
 * Reads a whole response.
 *
 * @param incoming - The response stream.
 * @returns The status, headers and body.
 */
function readAnswer(incoming: IncomingMessage): Promise<HttpAnswer> {
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("error", reject);
    incoming.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body });
    });
  });
}

/**
 * A 2025-era `initialize` request: the simplest complete MCP exchange a stateless server answers.
 *
 * @returns The JSON-RPC request.
 */
export function initializeRequest(): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: LEGACY_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "better-orca-mcp-image-smoke", version: "0.0.0" },
    },
  };
}

/**
 * Reads the JSON-RPC response from an answer sent as JSON or as server-sent events.
 *
 * @param answer - The HTTP answer.
 * @returns The first JSON-RPC message in the body.
 * @throws SyntaxError when the body holds no JSON message.
 */
export function readJsonRpc(answer: HttpAnswer): { result?: unknown; error?: unknown } {
  const isEventStream = answer.headers["content-type"]?.includes("text/event-stream") ?? false;
  if (!isEventStream) {
    return JSON.parse(answer.body);
  }
  const dataLine = answer.body.split("\n").find((line) => line.startsWith(EVENT_DATA_PREFIX));
  return JSON.parse(dataLine?.slice(EVENT_DATA_PREFIX.length) ?? "");
}
