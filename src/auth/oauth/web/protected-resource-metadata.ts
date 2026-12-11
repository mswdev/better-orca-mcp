import type { IncomingMessage, ServerResponse } from "node:http";
import type { Tier } from "../../../policy/tier.js";
import { SERVER_NAME } from "../../../server.js";
import type { HttpRoute } from "../../../transport/routes.js";
import { OAUTH_PATHS, type OAuthUrls } from "./oauth-urls.js";
import { tierScopesUpTo } from "./tier-scopes.js";

/**
 * The protected resource metadata document (RFC 9728), which tells a client that met a `401` on
 * `/mcp` which authorization server to use and which scopes exist. It is served where the
 * challenge points (the path-inserted location for `/mcp`) and at the root, which clients of the
 * 2025 revisions try.
 */

/** The status of a served document. */
const HTTP_OK = 200;

/** The document, as RFC 9728 section 2 names its fields. */
export interface ProtectedResourceMetadata {
  /** The resource, exactly as tokens are bound to it. */
  readonly resource: string;
  /** The one authorization server: this server's issuer. */
  readonly authorization_servers: readonly string[];
  /** The tier scopes a client may be given, lowest first; never `offline_access`. */
  readonly scopes_supported: readonly string[];
  /** Tokens go in the `Authorization` header only. */
  readonly bearer_methods_supported: readonly string[];
  /** A name for people. */
  readonly resource_name: string;
}

/**
 * Builds the document.
 *
 * @param urls - The OAuth URLs.
 * @param serverTier - The server tier; no higher tier scope is advertised.
 * @returns The document.
 */
export function protectedResourceMetadata(
  urls: OAuthUrls,
  serverTier: Tier,
): ProtectedResourceMetadata {
  return {
    resource: urls.resource,
    authorization_servers: [urls.issuer],
    scopes_supported: tierScopesUpTo(serverTier),
    bearer_methods_supported: ["header"],
    resource_name: SERVER_NAME,
  };
}

/**
 * The routes that serve the document: at the location the challenge names, and at the root.
 *
 * @param urls - The OAuth URLs.
 * @param serverTier - The server tier.
 * @returns Two `GET` routes.
 */
export function protectedResourceMetadataRoutes(urls: OAuthUrls, serverTier: Tier): HttpRoute[] {
  const body = JSON.stringify(protectedResourceMetadata(urls, serverTier));
  const handler = async (_request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // Public metadata: any web page may read it, as browser-based clients must.
    response.writeHead(HTTP_OK, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    });
    response.end(body);
  };
  const atResource = new URL(urls.resourceMetadata).pathname;
  return [
    { method: "GET", path: atResource, handler },
    { method: "GET", path: OAUTH_PATHS.protectedResourceMetadata, handler },
  ];
}
