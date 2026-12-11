import { describe, expect, it } from "vitest";
import type { HttpRoute } from "../routes.js";
import { HttpRouteTable } from "./route-registry.js";

const handler = async () => undefined;

const METADATA_ROUTE: HttpRoute = {
  method: "GET",
  path: "/.well-known/oauth-protected-resource",
  handler,
};

describe("HttpRouteTable", () => {
  it("matches a registered route on exact method and path", () => {
    const routes = new HttpRouteTable();

    routes.register(METADATA_ROUTE);

    expect(routes.match("GET", "/.well-known/oauth-protected-resource")).toBe(METADATA_ROUTE);
  });

  it.each([
    ["another method", "POST", "/.well-known/oauth-protected-resource"],
    ["a longer path", "GET", "/.well-known/oauth-protected-resource/mcp"],
    ["a trailing slash", "GET", "/.well-known/oauth-protected-resource/"],
    ["another case", "GET", "/.WELL-KNOWN/oauth-protected-resource"],
  ])("does not match %s", (_label, method, path) => {
    const routes = new HttpRouteTable();
    routes.register(METADATA_ROUTE);

    expect(routes.match(method, path)).toBeUndefined();
  });

  it("refuses a route for /mcp", () => {
    const routes = new HttpRouteTable();

    expect(() => routes.register({ method: "GET", path: "/mcp", handler })).toThrow(/\/mcp/);
  });

  it("refuses a second route for the same method and path", () => {
    const routes = new HttpRouteTable();
    routes.register(METADATA_ROUTE);

    expect(() => routes.register({ ...METADATA_ROUTE })).toThrow(/already registered/);
  });

  it("accepts the same path under another method", () => {
    const routes = new HttpRouteTable();
    routes.register(METADATA_ROUTE);

    routes.register({ ...METADATA_ROUTE, method: "POST" });

    expect(routes.match("POST", METADATA_ROUTE.path)?.method).toBe("POST");
  });
});
