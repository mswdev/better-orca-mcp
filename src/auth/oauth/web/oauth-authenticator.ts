import type { IncomingMessage } from "node:http";
import type { AuthContext } from "../../../policy/auth-context.js";
import { capTier, type Tier } from "../../../policy/tier.js";
import type {
  AuthenticationChallenge,
  AuthenticationResult,
  RequestAuthenticator,
} from "../../../transport/authenticator.js";
import { HTTP_STATUS } from "../../../transport/http/responses.js";
import { readBearerToken } from "../../bearer.js";
import type { LiveAccessToken } from "../access-token-lookup.js";
import type { OAuthUrls } from "./oauth-urls.js";
import { readSingleTier, tierScopesUpTo } from "./tier-scopes.js";

/** Finds the live access token a request presents, or `undefined` (`findLiveAccessToken`). */
export type AccessTokenLookup = (token: string) => LiveAccessToken | undefined;

/** What the authenticator needs. */
export interface OAuthAuthenticatorOptions {
  /** Looks up a presented token, with one read of the OAuth database. */
  readonly lookup: AccessTokenLookup;
  /** The OAuth URLs: the resource every token must be for, and the metadata challenges name. */
  readonly urls: OAuthUrls;
  /** The server tier: no caller's tier is above it. */
  readonly serverTier: Tier;
}

/**
 * Authenticates `/mcp` requests that carry an OAuth access token. A request is let in only when
 * all three hold, checked on every request:
 *
 * 1. the token is live: its record exists, has not expired and its grant was not revoked;
 * 2. its audience is exactly the resource, `<public origin>/mcp`, and nothing else;
 * 3. its scopes name exactly one tier, which is then capped at the server tier.
 *
 * Anything else, including a token with no tier scope or for another resource, gets `401` with
 * a challenge that points to the protected resource metadata, never a default tier.
 */
export class OAuthAuthenticator implements RequestAuthenticator {
  private readonly missingChallenge: AuthenticationChallenge;
  private readonly invalidChallenge: AuthenticationChallenge;

  /**
   * @param options - Token lookup, URLs and server tier.
   */
  constructor(private readonly options: OAuthAuthenticatorOptions) {
    const parameters = `resource_metadata="${options.urls.resourceMetadata}", scope="${tierScopesUpTo(options.serverTier).join(" ")}"`;
    this.missingChallenge = {
      status: HTTP_STATUS.unauthorized,
      wwwAuthenticate: `Bearer ${parameters}`,
      message: "Authentication required: sign in with OAuth",
    };
    this.invalidChallenge = {
      status: HTTP_STATUS.unauthorized,
      wwwAuthenticate: `Bearer error="invalid_token", ${parameters}`,
      message: "The access token is not valid for this server",
    };
  }

  /**
   * Authenticates one request from its `Authorization` header.
   *
   * @param request - The request to `/mcp`.
   * @returns The caller's context with scheme `oauth`, or a `401` challenge.
   */
  async authenticate(request: IncomingMessage): Promise<AuthenticationResult> {
    const token = readBearerToken(request.headers.authorization);
    if (token === undefined) {
      return { authenticated: false, challenge: this.missingChallenge };
    }
    const live = this.options.lookup(token);
    const tier = live === undefined ? undefined : this.tierOf(live);
    if (live === undefined || tier === undefined) {
      return { authenticated: false, challenge: this.invalidChallenge };
    }
    return { authenticated: true, auth: toAuthContext(live, tier) };
  }

  /** The token's capped tier, when it is for this resource only and names one tier. */
  private tierOf(token: LiveAccessToken): Tier | undefined {
    const { audiences, scopes } = token;
    if (audiences.length !== 1 || audiences[0] !== this.options.urls.resource) {
      return undefined;
    }
    const tier = readSingleTier(scopes);
    return tier === undefined ? undefined : capTier(tier, this.options.serverTier);
  }
}

/**
 * The caller's context: the client's id, its cleaned name if any, the tier, and the grant, which
 * only binds the pages of a long answer to the grant that asked.
 */
function toAuthContext(token: LiveAccessToken, tier: Tier): AuthContext {
  const { clientId, clientName, grantId } = token;
  const named = clientName === undefined ? {} : { clientName };
  return { scheme: "oauth", clientId, ...named, tier, grantId };
}
