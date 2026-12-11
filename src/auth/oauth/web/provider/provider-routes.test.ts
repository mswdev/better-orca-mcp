import { afterEach, describe, expect, it } from "vitest";
import { listTools } from "../../../../test-support/oauth/oauth-requests.js";
import {
  type OAuthTestServer,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { HttpRouteTable } from "../../../../transport/http/route-registry.js";
import { OAUTH_PATHS } from "../oauth-urls.js";
import { PROVIDER_ROUTE_PATHS } from "./provider-routes.js";

const METHODS = ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"] as const;
const servers: OAuthTestServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** Starts a server with registration on, so every route the server can have is registered. */
async function start(dynamicRegistration = true): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer({ dynamicRegistration });
  servers.push(server);
  return server;
}

/**
 * Every path the library could answer: its endpoints, the paths it derives from them, its
 * discovery documents and its development pages.
 */
function libraryPaths(): string[] {
  const paths = PROVIDER_ROUTE_PATHS;
  return [
    ...Object.values(paths),
    `${paths.authorization}/V1StGXR8_Z5jdHi6B-myT`,
    `${paths.registration}/some-client`,
    `${paths.end_session}/confirm`,
    `${paths.end_session}/success`,
    `${paths.code_verification}/V1StGXR8_Z5jdHi6B-myT`,
    "/.well-known/openid-configuration",
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-credential-issuer",
    "/interaction/V1StGXR8_Z5jdHi6B-myT",
    "/interaction/V1StGXR8_Z5jdHi6B-myT/abort",
    "/auth",
    "/token",
    "/reg",
    "/me",
    "/jwks",
    "/session/end",
    "/request",
    "/device",
    "/backchannel",
  ];
}

describe("the library's routes", () => {
  it("registers exactly the endpoints the server uses", async () => {
    const server = await start();

    const registered = server.oauth.routes.map(
      (route) =>
        `${route.method} ${route.path}${route.segmentPattern === undefined ? "" : "/<id>"}`,
    );

    expect(registered.sort()).toEqual(
      [
        "GET /oauth/authorize/<id>",
        "POST /oauth/token",
        "POST /oauth/revoke",
        "GET /oauth/jwks",
        "GET /.well-known/oauth-authorization-server",
        "GET /oauth/authorize",
        "POST /oauth/register",
        "GET /oauth/interaction",
        "POST /oauth/interaction",
        "GET /.well-known/oauth-protected-resource/mcp",
        "GET /.well-known/oauth-protected-resource",
      ].sort(),
    );
  });

  it("answers 404 itself for every other method and path the library knows", async () => {
    const server = await start();
    const table = new HttpRouteTable();
    for (const route of server.oauth.routes) {
      table.register(route);
    }
    const unregistered = libraryPaths().flatMap((path) =>
      METHODS.filter((method) => table.match(method, path) === undefined).map((method) => ({
        method,
        path,
      })),
    );

    const statuses: string[] = [];
    // One at a time: a burst of a hundred connections overflows the loopback listen queue.
    for (const { method, path } of unregistered) {
      const response = await fetch(`${server.origin}${path}`, { method });
      const body = (await response.json()) as { jsonrpc?: string };
      statuses.push(`${method} ${path} ${response.status} ${body.jsonrpc ?? "library"}`);
    }

    expect(unregistered.length).toBeGreaterThan(100);
    expect(statuses).toEqual(unregistered.map(({ method, path }) => `${method} ${path} 404 2.0`));
  });

  it("does not register registration when it is off", async () => {
    const server = await start(false);

    expect(server.oauth.routes.some((route) => route.path === OAUTH_PATHS.registration)).toBe(
      false,
    );
  });
});

describe("the metadata documents", () => {
  it("challenge an unauthenticated request to /mcp with the resource metadata's location", async () => {
    const server = await start();

    const response = await listTools(server.mcpUrl);

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${server.origin}/.well-known/oauth-protected-resource/mcp", scope="orca:observe orca:message orca:full-confirm orca:full"`,
    );
  });

  it("describe the resource at the location the challenge names and at the root", async () => {
    const server = await start();

    const documents = await Promise.all(
      ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"].map(
        async (path) => (await fetch(`${server.origin}${path}`)).json(),
      ),
    );

    for (const document of documents) {
      expect(document).toMatchObject({
        resource: `${server.origin}/mcp`,
        authorization_servers: [server.origin],
        bearer_methods_supported: ["header"],
      });
    }
  });

  it("describe an authorization server whose every endpoint is on the public origin and registered", async () => {
    const server = await start();
    const table = registeredTable(server);

    const metadata = await authorizationServerMetadata(server);
    const urls = Object.entries(metadata)
      .filter(([key]) => key.endsWith("_endpoint") || key.endsWith("_uri"))
      .map(([, value]) => new URL(String(value)));

    expect(metadata.issuer).toBe(server.origin);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.origin).toBe(server.origin);
      expect(["GET", "POST"].some((method) => table.match(method, url.pathname))).toBe(true);
    }
  });

  it("describe only what the server does", async () => {
    const server = await start();

    const metadata = await authorizationServerMetadata(server);

    expect(Object.keys(metadata).filter((key) => UNOFFERED_FEATURES.test(key))).toEqual([]);
    expect(metadata).toMatchObject({
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      authorization_response_iss_parameter_supported: true,
      client_id_metadata_document_supported: true,
    });
  });
});

/** Metadata entries of features the server turns off. */
const UNOFFERED_FEATURES =
  /pushed_authorization|end_session|userinfo|introspection|dpop|device|backchannel|request_object/;

/** The server's routes in a table, to ask what matches. */
function registeredTable(server: OAuthTestServer): HttpRouteTable {
  const table = new HttpRouteTable();
  for (const route of server.oauth.routes) {
    table.register(route);
  }
  return table;
}

/** The authorization server metadata document. */
async function authorizationServerMetadata(server: OAuthTestServer) {
  const response = await fetch(`${server.origin}/.well-known/oauth-authorization-server`);
  return (await response.json()) as Record<string, unknown>;
}
