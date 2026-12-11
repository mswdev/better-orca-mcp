/**
 * Plain HTTP requests to the server's MCP endpoint, published on a loopback port of this host.
 */

/** No single request to a healthy server should take this long. */
const REQUEST_TIMEOUT_MS = 10_000;
/** A 2025-era revision the server answers statelessly, so no session is needed. */
const LEGACY_PROTOCOL_VERSION = "2025-11-25";
/** Server-sent events carry each JSON-RPC message on a `data:` line. */
const EVENT_DATA_PREFIX = "data:";

/** An HTTP answer, read whole. */
export interface HttpAnswer {
  status: number;
  headers: Headers;
  body: string;
}

/** One request to the MCP endpoint. */
export interface McpPost {
  /** Host port published for the container's 3000/tcp. */
  port: number;
  /** JSON-RPC message to send. */
  message: unknown;
  /** Bearer token, or none for an anonymous request. */
  token?: string;
}

/**
 * Sends one JSON-RPC message to `POST /mcp`.
 *
 * @param post - Port, message and optional bearer token.
 * @returns The status, headers and body.
 */
export async function postMcp(post: McpPost): Promise<HttpAnswer> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (post.token !== undefined) {
    headers.authorization = `Bearer ${post.token}`;
  }
  const response = await fetch(`http://127.0.0.1:${post.port}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(post.message),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: response.status, headers: response.headers, body: await response.text() };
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
  const isEventStream = answer.headers.get("content-type")?.includes("text/event-stream") ?? false;
  if (!isEventStream) {
    return JSON.parse(answer.body);
  }
  const dataLine = answer.body.split("\n").find((line) => line.startsWith(EVENT_DATA_PREFIX));
  return JSON.parse(dataLine?.slice(EVENT_DATA_PREFIX.length) ?? "");
}
