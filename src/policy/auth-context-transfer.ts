import { z } from "zod";
import type { AuthContext, AuthScheme } from "./auth-context.js";
import { capTier, TIERS, type Tier } from "./tier.js";

/**
 * Carries a caller's {@link AuthContext} from the HTTP transport to the code that builds the
 * caller's MCP server. The transport authenticates a request, writes the context into the MCP
 * SDK's pass-through `AuthInfo.extra` with {@link writeAuthContext}, and the server factory reads
 * it back with {@link readAuthContext}. The SDK hands `authInfo` to the factory unchanged
 * (`McpRequestContext.authInfo` in `@modelcontextprotocol/server`), so the context never travels
 * over the network; the reader still validates it, because anything else that sets `extra` (a
 * later OAuth library, a bug) must not be able to grant access.
 */

/** The key under `AuthInfo.extra` that holds the caller's context. */
export const AUTH_CONTEXT_EXTRA_KEY = "better-orca-mcp/auth-context";

/** Longest accepted client id or client name; OAuth client ids are URLs at most this long. */
const MAX_CLIENT_TEXT_LENGTH = 2048;

/** Every authentication scheme, keyed by itself so the compiler catches a missing one. */
const AUTH_SCHEMES: { readonly [Scheme in AuthScheme]: Scheme } = {
  stdio: "stdio",
  bearer: "bearer",
  oauth: "oauth",
  none: "none",
};

/** Exactly the fields of {@link AuthContext}; anything more or less is refused. */
const AuthContextSchema = z.strictObject({
  scheme: z.enum(AUTH_SCHEMES),
  clientId: z.string().min(1).max(MAX_CLIENT_TEXT_LENGTH),
  clientName: z.string().max(MAX_CLIENT_TEXT_LENGTH).optional(),
  tier: z.enum(TIERS),
  grantId: z.string().min(1).max(MAX_CLIENT_TEXT_LENGTH).optional(),
});

/**
 * Builds the `AuthInfo.extra` object that carries a caller's context.
 *
 * @param auth - The context an authenticator established.
 * @returns A fresh object holding a copy of the context under {@link AUTH_CONTEXT_EXTRA_KEY}.
 */
export function writeAuthContext(auth: AuthContext): Record<string, unknown> {
  return { [AUTH_CONTEXT_EXTRA_KEY]: { ...auth } };
}

/**
 * Reads a caller's context back from `AuthInfo.extra`. Fails closed: a missing carrier, a
 * missing context, an unknown scheme or tier, a malformed field or an unexpected field all
 * return `undefined`, and the caller must then refuse the request rather than assume a tier.
 *
 * @param extra - `AuthInfo.extra` as the MCP SDK passed it, or `undefined` when there is none.
 * @param ceiling - The server's configured tier. The returned tier is never above it.
 * @returns The validated context with its tier capped at `ceiling`, or `undefined`.
 * @example readAuthContext(writeAuthContext({ scheme: "bearer", clientId: "bearer", tier: "full" }), "observe")?.tier // "observe"
 */
export function readAuthContext(
  extra: Readonly<Record<string, unknown>> | undefined,
  ceiling: Tier,
): AuthContext | undefined {
  const parsed = AuthContextSchema.safeParse(extra?.[AUTH_CONTEXT_EXTRA_KEY]);
  if (!parsed.success) {
    return undefined;
  }
  return { ...parsed.data, tier: capTier(parsed.data.tier, ceiling) };
}
