import type { IncomingMessage, ServerResponse } from "node:http";

/** The MCP endpoint. The HTTP transport owns it; it can never be registered as a route. */
export const MCP_ENDPOINT_PATH = "/mcp";

/** Methods a registered route may answer. */
export const HTTP_ROUTE_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "HEAD",
] as const;

/** One of {@link HTTP_ROUTE_METHODS}. */
export type HttpRouteMethod = (typeof HTTP_ROUTE_METHODS)[number];

/** Handles one request to a registered route and writes the whole response. */
export type HttpRouteHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

/** A non-MCP HTTP endpoint, such as OAuth metadata, authorization or token endpoints. */
export interface HttpRoute {
  /** The method it answers. */
  readonly method: HttpRouteMethod;
  /** Exact path: starts with `/`, no query, fragment or trailing slash. Matched exactly. */
  readonly path: string;
  /** The handler. */
  readonly handler: HttpRouteHandler;
}

/**
 * Extra HTTP routes served beside `/mcp`. This is the seam that lets OAuth add its endpoints
 * without changing the HTTP transport.
 *
 * Semantics the HTTP transport guarantees:
 * - Registered routes are served outside `/mcp`; `/mcp` itself can never be registered.
 * - They are subject to the same `Host` allow-list (DNS-rebinding protection) as `/mcp`.
 * - They are not behind request authentication: OAuth metadata, authorization and token
 *   endpoints must be reachable without a token. A route that needs protection checks it itself.
 * - Paths match exactly, after the transport drops the query string.
 */
export interface HttpRouteRegistry {
  /**
   * Adds a route.
   *
   * @param route - Method, exact path and handler.
   * @throws Error when the route is invalid (see {@link validateHttpRoute}) or the method and
   *   path are already registered.
   */
  register(route: HttpRoute): void;

  /**
   * Finds the route for a request.
   *
   * @param method - The request method.
   * @param path - The request path without its query string.
   * @returns The route, or `undefined` when none matches.
   */
  match(method: string, path: string): HttpRoute | undefined;
}

/** A path of `/`-separated segments of URL path characters, without query, fragment or trailing slash. */
const ROUTE_PATH_PATTERN = /^(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)+$/;

/**
 * Checks a route before it is registered.
 *
 * @param route - The route.
 * @throws Error when the method is unknown, the path is malformed, or the path is the MCP endpoint.
 */
export function validateHttpRoute(route: HttpRoute): void {
  if (!(HTTP_ROUTE_METHODS as readonly string[]).includes(route.method)) {
    throw new Error(`Unsupported route method: ${route.method}`);
  }
  if (!ROUTE_PATH_PATTERN.test(route.path)) {
    throw new Error("Route paths start with '/', with no query, fragment or trailing slash");
  }
  if (route.path === MCP_ENDPOINT_PATH) {
    throw new Error(`${MCP_ENDPOINT_PATH} belongs to the MCP transport and cannot be registered`);
  }
}
