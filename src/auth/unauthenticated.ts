import type { Tier } from "../policy/tier.js";
import type { AuthenticationResult, RequestAuthenticator } from "../transport/authenticator.js";

/** The client id of every caller when HTTP authentication is turned off. */
export const UNAUTHENTICATED_CLIENT_ID = "unauthenticated";

/**
 * Accepts every request, as scheme `none` at the server's tier. Used only when the operator sets
 * `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` and configures no other scheme: anyone who can reach the
 * port then has the server's tier, which by default can run commands on every paired machine.
 */
export class UnauthenticatedAuthenticator implements RequestAuthenticator {
  /**
   * @param serverTier - The configured server tier, which every caller inherits.
   */
  constructor(private readonly serverTier: Tier) {}

  /**
   * Accepts the request without reading it.
   *
   * @returns The anonymous caller's context.
   */
  async authenticate(): Promise<AuthenticationResult> {
    return {
      authenticated: true,
      auth: { scheme: "none", clientId: UNAUTHENTICATED_CLIENT_ID, tier: this.serverTier },
    };
  }
}
