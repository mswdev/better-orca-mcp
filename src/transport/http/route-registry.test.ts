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

  describe("prefix routes", () => {
    const RESUME_ROUTE: HttpRoute = {
      method: "GET",
      path: "/oauth/authorize",
      handler,
      segmentPattern: /^[A-Za-z0-9_-]{1,64}$/,
    };
    const AUTHORIZE_ROUTE: HttpRoute = { method: "GET", path: "/oauth/authorize", handler };

    /** A table holding the exact authorization route and the resume prefix route. */
    function tableWithBoth(): HttpRouteTable {
      const routes = new HttpRouteTable();
      routes.register(AUTHORIZE_ROUTE);
      routes.register(RESUME_ROUTE);
      return routes;
    }

    it("matches the prefix plus one segment the pattern accepts", () => {
      const routes = tableWithBoth();

      expect(routes.match("GET", "/oauth/authorize/V1StGXR8_Z5jdHi6B-myT")).toBe(RESUME_ROUTE);
    });

    it("leaves the exact path to the exact route", () => {
      const routes = tableWithBoth();

      expect(routes.match("GET", "/oauth/authorize")).toBe(AUTHORIZE_ROUTE);
    });

    it.each([
      ["an empty segment", "/oauth/authorize/"],
      ["two segments", "/oauth/authorize/abc/def"],
      ["a segment the pattern refuses", "/oauth/authorize/abc.def"],
      ["an encoded dot segment", "/oauth/authorize/%2e%2e"],
      ["a segment that is too long", `/oauth/authorize/${"a".repeat(65)}`],
      ["another method", "POST /oauth/authorize/abc"],
      ["another prefix", "/oauth/authorizex/abc"],
      ["the MCP endpoint", "/mcp"],
      ["an absolute-form target", "http://orca.example.com/oauth/authorize/abc"],
      ["no slash at all", "*"],
    ])("does not match %s", (_label, request) => {
      const routes = tableWithBoth();
      const [method, path] = request.includes(" ") ? request.split(" ") : ["GET", request];

      expect(routes.match(method ?? "", path ?? "")).toBeUndefined();
    });

    it("refuses a second prefix route for the same method and path", () => {
      const routes = tableWithBoth();

      expect(() => routes.register({ ...RESUME_ROUTE })).toThrow(/already registered/);
    });
  });
});
