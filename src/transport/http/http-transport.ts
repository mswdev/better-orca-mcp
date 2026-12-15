import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  createMcpHandler,
  type McpHttpHandler,
  type McpServerFactory,
  type ServerEventBus,
} from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import { readAuthContext } from "../../policy/auth-context-transfer.js";
import type { Tier } from "../../policy/tier.js";
import { type CallerServerFactory, createSdkLogger } from "../../server.js";
import type { RequestAuthenticator } from "../authenticator.js";
import type { TransportHandle } from "../lifecycle.js";
import type { HttpRouteRegistry } from "../routes.js";
import {
  HTTP_LIMITS,
  type HttpLimits,
  MAX_REQUEST_BODY_BYTES,
  serverOptionsFor,
} from "./http-limits.js";
import { createRequestListener } from "./request-pipeline.js";

/** What the HTTP transport needs. */
export interface HttpTransportOptions {
  /** Address to listen on (`MCP_HTTP_HOST`). */
  readonly host: string;
  /** Port to listen on (`MCP_HTTP_PORT`); 0 picks a free port. */
  readonly port: number;
  /** Host names the server answers, from `resolveAllowedHosts`. */
  readonly allowedHosts: readonly string[];
  /** The configured authenticators, in order; at least one. */
  readonly authenticators: readonly RequestAuthenticator[];
  /** Extra routes such as OAuth endpoints, served beside `/mcp`. */
  readonly routes: HttpRouteRegistry;
  /** The process's event bus, which `subscriptions/listen` streams listen on. */
  readonly bus: ServerEventBus;
  /** The configured server tier: no caller's tier is ever above it. */
  readonly serverTier: Tier;
  /** Builds the server instance for one authenticated request. */
  readonly createServer: CallerServerFactory;
  /** The server's logger. */
  readonly logger: Logger;
  /** The limits on connections and unfinished requests; {@link HTTP_LIMITS} outside tests. */
  readonly limits?: HttpLimits;
}

/** A running HTTP transport. */
export interface HttpTransportHandle extends TransportHandle {
  /** The port it listens on, which differs from the configured one only when that was 0. */
  readonly port: number;
}

/**
 * Serves MCP over Streamable HTTP at `POST /mcp`: protocol revision `2026-07-28`, stateless, and
 * 2025-era clients statelessly too (`createMcpHandler(factory, { legacy: "stateless" })` from
 * `@modelcontextprotocol/server`, mounted with `toNodeHandler` from `@modelcontextprotocol/node`).
 * The SDK handler checks no host, origin or credential, so the request pipeline does that in
 * front of it. A 2025-era HTTP client cannot receive change notifications or confirmation
 * prompts: it has no session for the server to reach it on. The server holds at most
 * `maxConnections` connections and closes requests that have not arrived whole within the limits
 * of {@link HTTP_LIMITS}; a per-address limit belongs to the proxy in front of it.
 *
 * @param options - Address, allow-list, authenticators, routes, bus, server factory, logger and
 *   limits.
 * @returns A handle whose `close` ends open exchanges and streams and closes the listener.
 * @throws Error when no authenticator is configured, or the address cannot be bound.
 */
export async function startHttpTransport(
  options: HttpTransportOptions,
): Promise<HttpTransportHandle> {
  if (options.authenticators.length === 0) {
    throw new Error("The HTTP transport needs at least one authenticator");
  }
  const limits = options.limits ?? HTTP_LIMITS;
  const handler = createHandler(options, limits);
  const mcp = toNodeHandler(handler, {
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    onerror: errorReporter(options.logger),
  });
  const listener = createRequestListener({ ...options, limits, mcp });
  const server = createServer(serverOptionsFor(limits), listener);
  server.maxConnections = limits.maxConnections;
  await listenOrClose(server, handler, options);
  return {
    port: (server.address() as AddressInfo).port,
    close: once(() => close(handler, server)),
  };
}

/**
 * The SDK's MCP handler: stateless for both eras, on the process's event bus, with at most
 * `maxListenStreams` listen streams open at once.
 */
function createHandler(options: HttpTransportOptions, limits: HttpLimits): McpHttpHandler {
  return createMcpHandler(createCallerFactory(options), {
    legacy: "stateless",
    bus: options.bus,
    logger: createSdkLogger(options.logger),
    onerror: errorReporter(options.logger),
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    maxSubscriptions: limits.maxListenStreams,
  });
}

/**
 * Logs what the SDK reports: refused requests (wrong media type, a factory that refused the
 * caller) and errors outside any response. The SDK has already answered the client.
 */
function errorReporter(logger: Logger): (error: Error) => void {
  return (error) => logger.warn({ err: error }, "MCP HTTP handler reported an error");
}

/**
 * The SDK's per-request factory: reads the caller's context from `authInfo` and builds that
 * caller's server. Fails closed: without a valid context it throws, the SDK answers with an
 * internal error, and no server instance (so no tool) exists for the request.
 */
function createCallerFactory(options: HttpTransportOptions): McpServerFactory {
  return ({ era, authInfo }) => {
    const auth = readAuthContext(authInfo?.extra, options.serverTier);
    if (auth === undefined) {
      throw new Error("Refused a request that carries no valid caller context");
    }
    return options.createServer({ auth, mode: "http", era });
  };
}

/** Binds the address, closing the MCP handler again when that fails. */
async function listenOrClose(
  server: Server,
  handler: McpHttpHandler,
  options: HttpTransportOptions,
): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(options.port, options.host, () => resolve());
    });
  } catch (error) {
    await handler.close();
    throw error;
  }
}

/**
 * Ends open exchanges and `subscriptions/listen` streams first, so their responses finish, then
 * closes the listener and every remaining connection, idle keep-alive ones included, which would
 * otherwise hold `server.close` open.
 */
async function close(handler: McpHttpHandler, server: Server): Promise<void> {
  await handler.close();
  const closed = promisify(server.close.bind(server))();
  server.closeAllConnections();
  await closed;
}

/** Runs an async action at most once; later calls get the first call's promise. */
function once(action: () => Promise<void>): () => Promise<void> {
  let result: Promise<void> | undefined;
  return () => {
    result ??= action();
    return result;
  };
}
