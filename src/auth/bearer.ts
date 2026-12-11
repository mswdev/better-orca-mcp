import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Tier } from "../policy/tier.js";
import { SERVER_NAME } from "../server.js";
import type {
  AuthenticationChallenge,
  AuthenticationResult,
  RequestAuthenticator,
} from "../transport/authenticator.js";

/** The client id of every caller that presents the static bearer token. */
export const BEARER_CLIENT_ID = "bearer";

/**
 * `Authorization: Bearer <token>` (RFC 6750 section 2.1): the scheme in any case, then the token
 * with no whitespace inside it.
 */
const BEARER_CREDENTIALS_PATTERN = /^Bearer +(\S+) *$/i;

/** HTTP's status for a request without valid credentials. */
const HTTP_UNAUTHORIZED = 401;

/** Hash both sides before comparing, so the comparison always sees equal lengths. */
const DIGEST_ALGORITHM = "sha256";

/** The answer to a request with no bearer token (RFC 6750 section 3: no error code). */
const MISSING_TOKEN_CHALLENGE: AuthenticationChallenge = {
  status: HTTP_UNAUTHORIZED,
  wwwAuthenticate: `Bearer realm="${SERVER_NAME}"`,
  message: "Authentication required",
};

/** The answer to a wrong token. The same whatever is wrong with it: length, any character, form. */
const INVALID_TOKEN_CHALLENGE: AuthenticationChallenge = {
  status: HTTP_UNAUTHORIZED,
  wwwAuthenticate: `Bearer realm="${SERVER_NAME}", error="invalid_token"`,
  message: "Invalid bearer token",
};

/**
 * Authenticates HTTP requests that present the one static bearer token from the configuration
 * (`MCP_HTTP_BEARER_TOKEN`). Every such caller is the same client, at the server's tier. Only a
 * hash of the token is kept, and tokens are compared as hashes in constant time.
 */
export class BearerAuthenticator implements RequestAuthenticator {
  private readonly expectedDigest: Buffer;

  /**
   * @param token - The configured token.
   * @param serverTier - The configured server tier, which a bearer caller inherits.
   */
  constructor(
    token: string,
    private readonly serverTier: Tier,
  ) {
    this.expectedDigest = digest(token);
  }

  /**
   * Checks the request's `Authorization` header.
   *
   * @param request - The request; only its headers are read.
   * @returns The bearer caller's context, or a `401` challenge.
   */
  async authenticate(request: IncomingMessage): Promise<AuthenticationResult> {
    const presented = readBearerToken(request.headers.authorization);
    if (presented === undefined) {
      return { authenticated: false, challenge: MISSING_TOKEN_CHALLENGE };
    }
    if (!timingSafeEqual(digest(presented), this.expectedDigest)) {
      return { authenticated: false, challenge: INVALID_TOKEN_CHALLENGE };
    }
    return {
      authenticated: true,
      auth: { scheme: "bearer", clientId: BEARER_CLIENT_ID, tier: this.serverTier },
    };
  }
}

/**
 * Reads the token of a `Bearer` authorization header (RFC 6750 section 2.1).
 *
 * @param header - The `Authorization` header, if any.
 * @returns The token, or `undefined` for any other header or none.
 */
export function readBearerToken(header: string | undefined): string | undefined {
  return header === undefined ? undefined : BEARER_CREDENTIALS_PATTERN.exec(header)?.[1];
}

/** The fixed-length digest of a token. */
function digest(token: string): Buffer {
  return createHash(DIGEST_ALGORITHM).update(token, "utf8").digest();
}
