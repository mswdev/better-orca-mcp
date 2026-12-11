import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { oauthUrlsFor } from "./oauth-urls.js";
import {
  protectedResourceMetadata,
  protectedResourceMetadataRoutes,
} from "./protected-resource-metadata.js";

const URLS = oauthUrlsFor("https://orca.example.com");

describe("protected resource metadata", () => {
  const closers: Array<() => void> = [];

  afterEach(() => {
    for (const close of closers.splice(0)) {
      close();
    }
  });

  it("names the resource, this issuer and the tier scopes up to the server tier", () => {
    expect(protectedResourceMetadata(URLS, "message")).toEqual({
      resource: "https://orca.example.com/mcp",
      authorization_servers: ["https://orca.example.com"],
      scopes_supported: ["orca:observe", "orca:message"],
      bearer_methods_supported: ["header"],
      resource_name: "better-orca-mcp",
    });
  });

  it("is served where the challenge points and at the root, readable by any page", async () => {
    const routes = protectedResourceMetadataRoutes(URLS, "full");
    const server = createServer((request, response) => {
      const route = routes.find((candidate) => candidate.path === request.url);
      void route?.handler(request, response);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closers.push(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const responses = await Promise.all(routes.map((route) => fetch(`${base}${route.path}`)));

    expect(routes.map((route) => `${route.method} ${route.path}`)).toEqual([
      "GET /.well-known/oauth-protected-resource/mcp",
      "GET /.well-known/oauth-protected-resource",
    ]);
    for (const response of responses) {
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(((await response.json()) as { resource: string }).resource).toBe(URLS.resource);
    }
  });
});
