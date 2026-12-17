import type { Tier } from "./tier.js";

/** How the caller proved who it is. `none` is HTTP with authentication explicitly turned off. */
export type AuthScheme = "stdio" | "bearer" | "oauth" | "none";

/** The client id given to the single stdio client. */
export const STDIO_CLIENT_ID = "stdio";

/** Who is calling, as the transport established it. The policy gate decides from this. */
export interface AuthContext {
  /** How the caller authenticated. */
  readonly scheme: AuthScheme;
  /** Stable id of the client: the OAuth client id, or a fixed id for stdio, bearer and none. */
  readonly clientId: string;
  /** Display name the client reported, when known. For audit and consent only, never for decisions. */
  readonly clientName?: string;
  /** The effective tier for this caller, never above the server's tier (see `capTier`). */
  readonly tier: Tier;
  /**
   * The OAuth grant the caller's token belongs to; set only by the OAuth authenticator. It is an
   * owner key and nothing else: it binds the pages of a long answer to the grant that asked
   * (`AnswerPageStore`), since one client id can hold several grants at different tiers. It is
   * never read for a decision and never written to the audit record, a log line or an error.
   */
  readonly grantId?: string;
}

/**
 * Builds the context for the stdio client, which inherits the server's tier.
 *
 * @param serverTier - The configured server tier.
 * @returns The stdio caller's context.
 */
export function createStdioAuthContext(serverTier: Tier): AuthContext {
  return { scheme: "stdio", clientId: STDIO_CLIENT_ID, tier: serverTier };
}
