/**
 * TEST SUPPORT ONLY: client metadata documents served from memory, for the OAuth library's
 * injected `fetch`. Tests never fetch from the network: every document lives on the placeholder
 * host below, and every URL asked for is recorded.
 */

/** The host the documents are published on; tests allow it as a metadata host. */
export const CLIENT_METADATA_HOST = "client.example.com";

const BASE = `https://${CLIENT_METADATA_HOST}/oauth`;

/** A local client like Claude Code: loopback redirects at any port, no application type. */
export const LOCAL_CLIENT_ID = `${BASE}/local-client.json`;
/** A hosted client like claude.ai: the hosted callback. */
export const HOSTED_CLIENT_ID = `${BASE}/hosted-client.json`;
/** A local client that declares a scope of its own: only the lowest tier. */
export const NARROW_SCOPE_CLIENT_ID = `${BASE}/narrow-scope-client.json`;
/** A local client whose own scope holds no tier at all. */
export const NO_TIER_CLIENT_ID = `${BASE}/no-tier-client.json`;
/** A client that only authenticates with a signed JWT, which this server does not offer. */
export const JWT_ONLY_CLIENT_ID = `${BASE}/jwt-only-client.json`;
/**
 * A hosted client with every field of ChatGPT's document (as published on 2026-12-10, hosts
 * replaced): it prefers a signed JWT in the older singular field, also offers `none` in the list,
 * names a signing algorithm, and lists a grant type this server does not offer.
 */
export const JWT_PREFERRING_CLIENT_ID = `${BASE}/jwt-preferring-client.json`;
/** A client whose only redirect URI is outside the allow-list. */
export const DISALLOWED_REDIRECT_CLIENT_ID = `${BASE}/disallowed-redirect-client.json`;
/** A client whose name tries to inject markup and control characters. */
export const HOSTILE_NAME_CLIENT_ID = `${BASE}/hostile-name-client.json`;

/** A name that would break out of HTML and reorder text if shown raw. */
export const HOSTILE_CLIENT_NAME = `<script>alert(1)</script>"><img src=x>‮evil\nname`;

const LOOPBACK_REDIRECTS = ["http://localhost/callback", "http://127.0.0.1/callback"];
const PUBLIC_CLIENT = {
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
};

const DOCUMENTS: ReadonlyMap<string, Record<string, unknown>> = new Map<
  string,
  Record<string, unknown>
>([
  [
    LOCAL_CLIENT_ID,
    { client_name: "Local client", redirect_uris: LOOPBACK_REDIRECTS, ...PUBLIC_CLIENT },
  ],
  [
    HOSTED_CLIENT_ID,
    {
      client_name: "Hosted client",
      redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
      ...PUBLIC_CLIENT,
    },
  ],
  [
    NARROW_SCOPE_CLIENT_ID,
    {
      client_name: "Narrow client",
      redirect_uris: LOOPBACK_REDIRECTS,
      scope: "orca:observe",
      ...PUBLIC_CLIENT,
    },
  ],
  [
    NO_TIER_CLIENT_ID,
    {
      client_name: "No tier",
      redirect_uris: LOOPBACK_REDIRECTS,
      scope: "offline_access",
      ...PUBLIC_CLIENT,
    },
  ],
  [
    JWT_ONLY_CLIENT_ID,
    {
      client_name: "JWT client",
      redirect_uris: LOOPBACK_REDIRECTS,
      ...PUBLIC_CLIENT,
      token_endpoint_auth_method: "private_key_jwt",
      jwks_uri: `${BASE}/jwks.json`,
    },
  ],
  [
    JWT_PREFERRING_CLIENT_ID,
    {
      client_name: "JWT-preferring client",
      client_uri: `https://${CLIENT_METADATA_HOST}/`,
      logo_uri: "https://static.example.com/logo.png",
      redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
      token_endpoint_auth_signing_alg: "RS256",
      jwks_uri: `${BASE}/jwks.json`,
    },
  ],
  [
    DISALLOWED_REDIRECT_CLIENT_ID,
    {
      client_name: "Elsewhere",
      redirect_uris: ["https://attacker.example/callback"],
      ...PUBLIC_CLIENT,
    },
  ],
  [
    HOSTILE_NAME_CLIENT_ID,
    { client_name: HOSTILE_CLIENT_NAME, redirect_uris: LOOPBACK_REDIRECTS, ...PUBLIC_CLIENT },
  ],
]);

/** Serves the documents and records what was asked for. */
export class ClientMetadataDocuments {
  /** Every URL fetched, in order. */
  readonly fetched: string[] = [];

  /** The `fetch` to give the OAuth library. */
  readonly fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    this.fetched.push(url);
    const document = DOCUMENTS.get(url);
    if (document === undefined) {
      return new Response("not found", { status: 404 });
    }
    return Response.json(
      { client_id: url, ...document },
      { headers: { "cache-control": "max-age=60" } },
    );
  };
}
