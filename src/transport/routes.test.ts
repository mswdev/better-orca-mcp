import { describe, expect, it } from "vitest";
import {
  type HttpRoute,
  type HttpRouteMethod,
  MCP_ENDPOINT_PATH,
  validateHttpRoute,
} from "./routes.js";

/** A route with a handler that does nothing. */
function route(method: string, path: string): HttpRoute {
  return { method: method as HttpRouteMethod, path, handler: async () => {} };
}

describe("validateHttpRoute", () => {
  it.each([
    ["GET", "/.well-known/oauth-protected-resource/mcp"],
    ["GET", "/.well-known/oauth-authorization-server"],
    ["POST", "/oauth/token"],
    ["GET", "/mcp-health"],
  ])("accepts %s %s", (method, path) => {
    expect(() => validateHttpRoute(route(method, path))).not.toThrow();
  });

  it("refuses the MCP endpoint", () => {
    expect(() => validateHttpRoute(route("GET", MCP_ENDPOINT_PATH))).toThrow(
      /cannot be registered/,
    );
  });

  it.each([
    "",
    "/",
    "oauth/token",
    "/oauth/token/",
    "/oauth?x=1",
    "/oauth#top",
    "/oauth//token",
    "/a b",
  ])("refuses the path %j", (path) => {
    expect(() => validateHttpRoute(route("GET", path))).toThrow(/Route paths/);
  });

  it("refuses an unknown method", () => {
    expect(() => validateHttpRoute(route("TRACE", "/oauth"))).toThrow(/Unsupported route method/);
  });
});
