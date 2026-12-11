import { type HttpRoute, type HttpRouteRegistry, validateHttpRoute } from "../routes.js";

/**
 * The HTTP transport's table of extra routes. Routes match on exact method and path; `/mcp`,
 * malformed routes and duplicates are refused at registration (see {@link HttpRouteRegistry}).
 */
export class HttpRouteTable implements HttpRouteRegistry {
  private readonly routes = new Map<string, HttpRoute>();

  /**
   * Adds a route.
   *
   * @param route - Method, exact path and handler.
   * @throws Error when the route is invalid or its method and path are already registered.
   */
  register(route: HttpRoute): void {
    validateHttpRoute(route);
    const key = routeKey(route.method, route.path);
    if (this.routes.has(key)) {
      throw new Error(`A route for ${route.method} ${route.path} is already registered`);
    }
    this.routes.set(key, route);
  }

  /**
   * Finds the route for a request.
   *
   * @param method - The request method, as Node reports it (upper case).
   * @param path - The request path without its query string.
   * @returns The route, or `undefined` when none matches exactly.
   */
  match(method: string, path: string): HttpRoute | undefined {
    return this.routes.get(routeKey(method, path));
  }
}

/** The table key of one method and path. */
function routeKey(method: string, path: string): string {
  return `${method} ${path}`;
}
