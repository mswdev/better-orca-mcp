import { type HttpRoute, type HttpRouteRegistry, validateHttpRoute } from "../routes.js";

/** Separates path segments. */
const SEGMENT_SEPARATOR = "/";

/**
 * The HTTP transport's table of extra routes. Routes match on exact method and path; a prefix
 * route (one with a `segmentPattern`) matches its path plus exactly one segment that its pattern
 * matches in full. `/mcp`, malformed routes and duplicates are refused at registration (see
 * {@link HttpRouteRegistry}).
 */
export class HttpRouteTable implements HttpRouteRegistry {
  private readonly exactRoutes = new Map<string, HttpRoute>();
  private readonly prefixRoutes = new Map<string, HttpRoute>();

  /**
   * Adds a route.
   *
   * @param route - Method, exact path, handler and, for a prefix route, its segment pattern.
   * @throws Error when the route is invalid or its method and path are already registered as
   *   the same kind of route.
   */
  register(route: HttpRoute): void {
    validateHttpRoute(route);
    const table = route.segmentPattern === undefined ? this.exactRoutes : this.prefixRoutes;
    const key = routeKey(route.method, route.path);
    if (table.has(key)) {
      throw new Error(`A route for ${route.method} ${route.path} is already registered`);
    }
    table.set(key, route);
  }

  /**
   * Finds the route for a request: an exact route first, then a prefix route whose path is the
   * request path without its last segment and whose pattern matches that segment.
   *
   * @param method - The request method, as Node reports it (upper case).
   * @param path - The request path without its query string.
   * @returns The route, or `undefined` when none matches.
   */
  match(method: string, path: string): HttpRoute | undefined {
    const exact = this.exactRoutes.get(routeKey(method, path));
    if (exact !== undefined) {
      return exact;
    }
    const separator = path.lastIndexOf(SEGMENT_SEPARATOR);
    const prefix = this.prefixRoutes.get(routeKey(method, path.slice(0, separator)));
    const segment = path.slice(separator + 1);
    return prefix?.segmentPattern?.test(segment) === true ? prefix : undefined;
  }
}

/** The table key of one method and path. */
function routeKey(method: string, path: string): string {
  return `${method} ${path}`;
}
