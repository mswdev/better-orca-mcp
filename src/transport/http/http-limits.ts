import type { ServerOptions } from "node:http";

/**
 * What the HTTP server lets one connection hold, and for how long, in one place. Every limit
 * here measures only what a client sends or how many connections it holds. None measures a
 * response: once a request has arrived whole, its answer may take as long as it needs (a long
 * tool call, a `subscriptions/listen` stream), and `server.timeout`, which would end a connection
 * that is merely quiet, stays at Node's 0 (off). Node checks the two request limits every
 * `checkIntervalMs`, so a connection over one closes within that interval after it.
 * The idle time between an answer and the next request stays at Node's defaults:
 * `keepAliveTimeout` (5 seconds) plus `keepAliveTimeoutBuffer` (1 second), which Node adds to it
 * (`server.keepAliveTimeoutBuffer` in Node's `http` documentation, from v24.6.0), so an idle
 * connection closes about 6 seconds after its last answer: already short enough that it frees its
 * place quickly, and long enough that a client's next call reuses its connection.
 */

const BYTES_PER_MEBIBYTE = 1024 * 1024;

/**
 * The largest request body read, in bytes. A tool call's arguments are small; the largest
 * expected are code-mode scripts, far below this. Larger bodies are answered `413` before any
 * server instance is built.
 */
export const MAX_REQUEST_BODY_BYTES = BYTES_PER_MEBIBYTE;

/**
 * `subscriptions/listen` streams open at once, server-wide. The SDK caps them per handler only
 * (`maxSubscriptions` of `createMcpHandler`, 1,024 by default); it has no cap per session or per
 * caller. A client listens on one stream, so this serves far more clients than one operator has.
 */
export const MAX_LISTEN_STREAMS = 256;

/**
 * Connections beside the listen streams: calls in flight, keep-alive connections between calls,
 * and the OAuth pages. Even with every listen stream open, this many remain for everything else.
 */
export const MAX_CALL_CONNECTIONS = 256;

/** The HTTP server's limits on connections and on requests that have not arrived whole. */
export interface HttpLimits {
  /**
   * From the moment the connection is accepted, or a later request on it begins, until that
   * request's headers are complete; then `408` and a close. A connection that never sends a byte
   * is closed too: Node starts the clock when it accepts the connection, for exactly that case
   * (`src/node_http_parser.cc`).
   */
  readonly headersTimeoutMs: number;
  /** As {@link HttpLimits.headersTimeoutMs}, until the request's body is complete. */
  readonly requestTimeoutMs: number;
  /** How often Node checks the two request limits. */
  readonly checkIntervalMs: number;
  /** Connections open at once; Node closes a new one at once past it. */
  readonly maxConnections: number;
  /** `subscriptions/listen` streams open at once (the SDK's `maxSubscriptions`). */
  readonly maxListenStreams: number;
  /** How long the server reads a body declared over the cap, so its sender sees the `413`. */
  readonly oversizedBodyDrainMs: number;
}

/**
 * The limits the server runs with. Headers are a few kilobytes and arrive in well under 10
 * seconds on any working link; a whole request is at most {@link MAX_REQUEST_BODY_BYTES} on
 * `/mcp` (16 KiB on the OAuth forms), which 30 seconds carries at 35 KB/s.
 */
export const HTTP_LIMITS: HttpLimits = {
  headersTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
  checkIntervalMs: 1_000,
  maxConnections: MAX_LISTEN_STREAMS + MAX_CALL_CONNECTIONS,
  maxListenStreams: MAX_LISTEN_STREAMS,
  oversizedBodyDrainMs: 5_000,
};

/**
 * The options `createServer` takes for these limits; `maxConnections` is set on the server.
 *
 * @param limits - The limits.
 * @returns The server options.
 */
export function serverOptionsFor(limits: HttpLimits): ServerOptions {
  return {
    headersTimeout: limits.headersTimeoutMs,
    requestTimeout: limits.requestTimeoutMs,
    connectionsCheckingInterval: limits.checkIntervalMs,
  };
}
