import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { RequestAuthenticator } from "../authenticator.js";
import { type HttpRouteRegistry, MCP_ENDPOINT_PATH } from "../routes.js";
import { authenticateRequest, toAuthInfo } from "./authentication.js";
import { isAllowedHost, isAllowedOrigin } from "./host-allow-list.js";
import { type HttpLimits, MAX_REQUEST_BODY_BYTES } from "./http-limits.js";
import { isDeclaredOver, refuseOversizedBody } from "./oversized-body.js";
import { HTTP_STATUS, writeChallenge, writeInternalError, writeRefusal } from "./responses.js";

/** The only method `/mcp` answers: the server is stateless, so there is no GET stream or DELETE. */
const MCP_METHOD = "POST";

/** Serves one MCP request; `toNodeHandler`'s result outside tests. */
export type McpRequestHandler = (
  request: IncomingMessage & { auth?: AuthInfo },
  response: ServerResponse,
) => Promise<void>;

/** What the request pipeline needs. */
export interface RequestPipeline {
  /** Host names the server answers, from `resolveAllowedHosts`. */
  readonly allowedHosts: readonly string[];
  /** Extra routes, served before authentication. */
  readonly routes: HttpRouteRegistry;
  /** The configured authenticators, in order. */
  readonly authenticators: readonly RequestAuthenticator[];
  /** Serves an authenticated MCP request. */
  readonly mcp: McpRequestHandler;
  /** Receives unexpected failures. */
  readonly logger: Logger;
  /** The server's limits; the request pipeline reads how long it drains an oversized body. */
  readonly limits: HttpLimits;
}

/**
 * Builds the `node:http` request listener. Each request passes, in order: the `Host` allow-list
 * (every path); a registered route, which then answers without authentication; `/mcp` with
 * `POST` only; the `Origin` check; authentication; the body's declared length; and finally the
 * MCP handler, which receives the caller's context. Anything that fails a step is answered there and goes no further.
 *
 * @param pipeline - Allow-list, routes, authenticators, MCP handler and logger.
 * @returns A listener for `createServer`.
 */
export function createRequestListener(
  pipeline: RequestPipeline,
): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    handleRequest(request, response, pipeline).catch((error: unknown) => {
      pipeline.logger.error({ err: error }, "HTTP request failed");
      writeInternalError(response);
    });
  };
}

/** Runs one request through the steps described on {@link createRequestListener}. */
async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pipeline: RequestPipeline,
): Promise<void> {
  if (!isAllowedHost(request.headers.host, pipeline.allowedHosts)) {
    writeRefusal(response, forbidden("Host header not allowed (see MCP_HTTP_ALLOWED_HOSTS)"));
    return;
  }
  const path = requestPath(request.url);
  const route = pipeline.routes.match(request.method ?? "", path);
  if (route !== undefined) {
    await route.handler(request, response);
    return;
  }
  if (path !== MCP_ENDPOINT_PATH) {
    writeRefusal(response, { status: HTTP_STATUS.notFound, message: "Not found" });
    return;
  }
  await handleMcpRequest(request, response, pipeline);
}

/** Checks the method, `Origin` and credentials of a request to `/mcp`, then serves it. */
async function handleMcpRequest(
  request: IncomingMessage & { auth?: AuthInfo },
  response: ServerResponse,
  pipeline: RequestPipeline,
): Promise<void> {
  if (request.method !== MCP_METHOD) {
    writeRefusal(response, methodNotAllowed());
    return;
  }
  if (!isAllowedOrigin(request.headers.origin, pipeline.allowedHosts)) {
    writeRefusal(response, forbidden("Origin not allowed"));
    return;
  }
  const result = await authenticateRequest(pipeline.authenticators, request);
  if (!result.authenticated) {
    pipeline.logger.info(
      { status: result.challenge.status },
      "Refused an unauthenticated MCP request",
    );
    writeChallenge(response, result.challenge);
    return;
  }
  const { scheme, clientId } = result.auth;
  pipeline.logger.debug({ scheme, clientId }, "Serving an authenticated MCP request");
  request.auth = toAuthInfo(result.auth);
  await serveMcp(request, response, pipeline);
}

/**
 * Hands an authenticated request to the MCP handler, unless its declared body is over the cap:
 * that one is answered `413` here, so the client receives it while still sending (see
 * {@link refuseOversizedBody}). Only an authenticated caller's body is ever read away.
 */
async function serveMcp(
  request: IncomingMessage & { auth?: AuthInfo },
  response: ServerResponse,
  pipeline: RequestPipeline,
): Promise<void> {
  if (isDeclaredOver(request, MAX_REQUEST_BODY_BYTES)) {
    const drainMs = pipeline.limits.oversizedBodyDrainMs;
    refuseOversizedBody(request, response, { maxBytes: MAX_REQUEST_BODY_BYTES, drainMs });
    return;
  }
  await pipeline.mcp(request, response);
}

/**
 * The request path without its query string or fragment. Read from the raw target, not through
 * `URL`, which would treat a target such as `//mcp` as a host name.
 */
function requestPath(target: string | undefined): string {
  const path = target ?? "/";
  const end = path.search(/[?#]/);
  return end === -1 ? path : path.slice(0, end);
}

/** A `403` refusal. */
function forbidden(message: string) {
  return { status: HTTP_STATUS.forbidden, message };
}

/** The `405` refusal for `/mcp`, naming the one method it answers. */
function methodNotAllowed() {
  return {
    status: HTTP_STATUS.methodNotAllowed,
    message: "Method not allowed",
    headers: { allow: MCP_METHOD },
  };
}
