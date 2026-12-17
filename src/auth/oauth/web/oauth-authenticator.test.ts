import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import type { Tier } from "../../../policy/tier.js";
import type { LiveAccessToken } from "../access-token-lookup.js";
import { OAuthAuthenticator } from "./oauth-authenticator.js";
import { oauthUrlsFor } from "./oauth-urls.js";

const URLS = oauthUrlsFor("https://orca.example.com");
const TOKEN = "fake-access-token-0123456789";
const METADATA =
  'resource_metadata="https://orca.example.com/.well-known/oauth-protected-resource/mcp"';

/** A live token for the resource with one tier. */
const LIVE: LiveAccessToken = {
  clientId: "https://client.example.com/oauth/client.json",
  clientName: "Example client",
  grantId: "grant",
  scopes: ["orca:full-confirm"],
  audiences: [URLS.resource],
  expiresAt: Number.MAX_SAFE_INTEGER,
};

/** A request with the given authorization header. */
function request(authorization?: string): IncomingMessage {
  return { headers: authorization === undefined ? {} : { authorization } } as IncomingMessage;
}

/** An authenticator whose lookup knows one token. */
function authenticator(token: LiveAccessToken | undefined, serverTier: Tier = "full") {
  const lookup = (presented: string) => (presented === TOKEN ? token : undefined);
  return new OAuthAuthenticator({ lookup, urls: URLS, serverTier });
}

describe("OAuthAuthenticator", () => {
  it("lets in a live token for the resource with its one tier", async () => {
    const result = await authenticator(LIVE).authenticate(request(`Bearer ${TOKEN}`));

    expect(result).toEqual({
      authenticated: true,
      auth: {
        scheme: "oauth",
        clientId: LIVE.clientId,
        clientName: "Example client",
        tier: "full-confirm",
        grantId: LIVE.grantId,
      },
    });
  });

  it("caps the tier at the server tier", async () => {
    const full = { ...LIVE, scopes: ["orca:full"] };

    const result = await authenticator(full, "observe").authenticate(request(`Bearer ${TOKEN}`));

    expect(result.authenticated && result.auth.tier).toBe("observe");
  });

  it("names no client when the grant has no name", async () => {
    const { clientName: _name, ...unnamed } = LIVE;

    const result = await authenticator(unnamed).authenticate(request(`Bearer ${TOKEN}`));

    expect(result.authenticated && result.auth).toEqual({
      scheme: "oauth",
      clientId: LIVE.clientId,
      tier: "full-confirm",
      grantId: LIVE.grantId,
    });
  });

  it("challenges a request without a token, pointing to the metadata and the tier scopes", async () => {
    const result = await authenticator(LIVE, "message").authenticate(request());

    expect(result).toEqual({
      authenticated: false,
      challenge: {
        status: 401,
        wwwAuthenticate: `Bearer ${METADATA}, scope="orca:observe orca:message"`,
        message: expect.any(String),
      },
    });
  });

  it.each([
    ["an unknown, expired or revoked token", undefined, `Bearer ${TOKEN}`],
    ["another token", LIVE, "Bearer other-token"],
    ["no audience", { ...LIVE, audiences: [] }, `Bearer ${TOKEN}`],
    [
      "another resource",
      { ...LIVE, audiences: ["https://other.example.com/mcp"] },
      `Bearer ${TOKEN}`,
    ],
    [
      "a second audience",
      { ...LIVE, audiences: [URLS.resource, "https://other.example.com"] },
      `Bearer ${TOKEN}`,
    ],
    ["no tier scope", { ...LIVE, scopes: ["offline_access"] }, `Bearer ${TOKEN}`],
    ["two tier scopes", { ...LIVE, scopes: ["orca:observe", "orca:full"] }, `Bearer ${TOKEN}`],
  ])(
    "refuses %s with an invalid_token challenge, never a default tier",
    async (_label, live, header) => {
      const result = await authenticator(live).authenticate(request(header));

      expect(result.authenticated).toBe(false);
      expect(!result.authenticated && result.challenge).toEqual({
        status: 401,
        wwwAuthenticate: `Bearer error="invalid_token", ${METADATA}, scope="orca:observe orca:message orca:full-confirm orca:full"`,
        message: "The access token is not valid for this server",
      });
    },
  );

  it("does not echo the token in a challenge", async () => {
    const result = await authenticator(undefined).authenticate(request(`Bearer ${TOKEN}`));

    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
});
