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
  /**
   * Makes this a prefix route, for an endpoint whose last path segment is a value, such as an
   * OAuth library's `/oauth/authorize/<id>` resume step. It then answers only
   * `<path>/<segment>`, never `<path>` itself: exactly one more segment, which must match this
   * pattern in full before the handler sees the request. The pattern must be anchored (`^…$`)
   * and carry neither the `g` nor the `y` flag, which would make matching depend on earlier
   * requests.
   *
   * @example /^[A-Za-z0-9_-]{1,64}$/
   */
  readonly segmentPattern?: RegExp;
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
 * - Paths match exactly, after the transport drops the query string. A prefix route (one with a
 *   `segmentPattern`) adds one more segment, matched in full by its pattern, and nothing else.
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

/** Flags that make a regular expression remember where its last match ended. */
const STATEFUL_REGEXP_FLAGS = /[gy]/;

/**
 * Checks a route before it is registered.
 *
 * @param route - The route.
 * @throws Error when the method is unknown, the path is malformed, the path is the MCP endpoint,
 *   or a segment pattern is not anchored or is stateful.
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
  if (route.segmentPattern !== undefined && !isStrictSegmentPattern(route.segmentPattern)) {
    throw new Error("A segment pattern must be anchored with ^ and $, without the g or y flag");
  }
}

/** True for a pattern that can only match a whole segment and keeps no state between matches. */
function isStrictSegmentPattern(pattern: RegExp): boolean {
  const { source, flags } = pattern;
  return source.startsWith("^") && source.endsWith("$") && !STATEFUL_REGEXP_FLAGS.test(flags);
}
