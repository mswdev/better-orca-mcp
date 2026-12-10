import type { IncomingMessage } from "node:http";
import type { AuthContext } from "../policy/auth-context.js";

/** HTTP status of a refused request: `401` to (re)authenticate, `403` when authenticated but not allowed. */
export type ChallengeStatus = 401 | 403;

/** How to refuse an unauthenticated or unauthorised request. */
export interface AuthenticationChallenge {
  /** HTTP status to answer with. */
  readonly status: ChallengeStatus;
  /**
   * `WWW-Authenticate` header value, for example
   * `Bearer resource_metadata="https://orca.example.com/.well-known/oauth-protected-resource/mcp"`.
   */
  readonly wwwAuthenticate?: string;
  /** Explanation safe to show to the client. Never echoes the presented credential. */
  readonly message: string;
}

/** The outcome of authenticating one request. */
export type AuthenticationResult =
  | { readonly authenticated: true; readonly auth: AuthContext }
  | { readonly authenticated: false; readonly challenge: AuthenticationChallenge };

/**
 * Turns an HTTP request's credentials into an {@link AuthContext}. This is the seam that lets
 * OAuth join static bearer tokens without changing the HTTP transport.
 *
 * Several authenticators can be configured. The transport tries them in order and uses the
 * first `authenticated` result. When none succeeds it answers with the first `403` challenge if
 * there is one, otherwise with the first authenticator's `401` challenge, so list the OAuth
 * authenticator first when both are on: its challenge points clients at the RFC 9728 metadata.
 */
export interface RequestAuthenticator {
  /**
   * Authenticates one request to `/mcp`.
   *
   * @param request - The incoming request; read its headers, never its body.
   * @returns An authenticated context, or the challenge to answer with.
   */
  authenticate(request: IncomingMessage): Promise<AuthenticationResult>;
}
