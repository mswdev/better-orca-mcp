import { MCP_ENDPOINT_PATH } from "../../../transport/routes.js";

/**
 * Where the OAuth endpoints live. Every URL is built from `MCP_PUBLIC_URL`, never from a request,
 * so a client-sent `Host` or forwarding header cannot change the issuer or the resource.
 */

/** The path of every OAuth endpoint the server may serve. */
export const OAUTH_PATHS = {
  /** The authorization endpoint (GET only). */
  authorization: "/oauth/authorize",
  /** The token endpoint. */
  token: "/oauth/token",
  /** Dynamic client registration, served only when it is on. */
  registration: "/oauth/register",
  /** Token revocation (RFC 7009). */
  revocation: "/oauth/revoke",
  /** The public keys, always advertised by the library; no ID tokens are issued. */
  jwks: "/oauth/jwks",
  /** The login and consent page of ours. */
  interaction: "/oauth/interaction",
  /** Authorization server metadata (RFC 8414). */
  authorizationServerMetadata: "/.well-known/oauth-authorization-server",
  /** Protected resource metadata (RFC 9728), at the root. */
  protectedResourceMetadata: "/.well-known/oauth-protected-resource",
} as const;

/** The absolute URLs OAuth is built on. */
export interface OAuthUrls {
  /** The public origin, such as `https://orca.example.com`. */
  readonly origin: URL;
  /** The authorization server's issuer: the public origin, without a trailing slash. */
  readonly issuer: string;
  /** The protected resource every token is for: `<origin>/mcp`, compared exactly. */
  readonly resource: string;
  /** The resource's metadata document, which every `401` points to (RFC 9728 section 3.1). */
  readonly resourceMetadata: string;
}

/**
 * Builds the OAuth URLs from the public URL.
 *
 * @param publicUrl - `MCP_PUBLIC_URL`, an origin that `findOAuthPublicUrlProblem` accepted.
 * @returns The issuer, resource and metadata URLs.
 * @example oauthUrlsFor("https://orca.example.com").resource // "https://orca.example.com/mcp"
 */
export function oauthUrlsFor(publicUrl: string): OAuthUrls {
  const origin = new URL(new URL(publicUrl).origin);
  const issuer = origin.origin;
  return {
    origin,
    issuer,
    resource: `${issuer}${MCP_ENDPOINT_PATH}`,
    resourceMetadata: `${issuer}${OAUTH_PATHS.protectedResourceMetadata}${MCP_ENDPOINT_PATH}`,
  };
}
