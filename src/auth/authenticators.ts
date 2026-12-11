import type { Logger } from "pino";
import type { Env } from "../config/env.js";
import type { RequestAuthenticator } from "../transport/authenticator.js";
import { BearerAuthenticator } from "./bearer.js";
import { UnauthenticatedAuthenticator } from "./unauthenticated.js";

/**
 * Builds the HTTP authenticators the configuration asks for, in the order the transport tries
 * them. OAuth, when it exists, goes first: its `401` challenge points clients at the
 * protected-resource metadata, and the chain answers with the first authenticator's challenge.
 *
 * - `MCP_OAUTH_ENABLED=true`: refused for now, because this build has no OAuth; starting without
 *   the scheme the operator asked for would surprise them.
 * - `MCP_HTTP_BEARER_TOKEN`: the bearer authenticator. `MCP_HTTP_ALLOW_UNAUTHENTICATED` is then
 *   ignored, with a warning.
 * - Otherwise `MCP_HTTP_ALLOW_UNAUTHENTICATED=true`: every request is accepted, with a loud
 *   warning.
 *
 * @param env - The validated configuration.
 * @param logger - Receives the warnings.
 * @returns At least one authenticator.
 * @throws Error when OAuth is asked for, or no scheme is configured.
 */
export function createAuthenticators(env: Env, logger: Logger): RequestAuthenticator[] {
  if (env.MCP_OAUTH_ENABLED) {
    throw new Error(
      "MCP_OAUTH_ENABLED=true: OAuth is not available in this version; use MCP_HTTP_BEARER_TOKEN",
    );
  }
  if (env.MCP_HTTP_BEARER_TOKEN !== undefined) {
    warnIfOptOutIgnored(env, logger);
    return [new BearerAuthenticator(env.MCP_HTTP_BEARER_TOKEN, env.ORCA_MCP_TIER)];
  }
  if (env.MCP_HTTP_ALLOW_UNAUTHENTICATED) {
    warnUnauthenticated(env, logger);
    return [new UnauthenticatedAuthenticator(env.ORCA_MCP_TIER)];
  }
  throw new Error(
    "The HTTP transport needs MCP_HTTP_BEARER_TOKEN (or _FILE), or MCP_HTTP_ALLOW_UNAUTHENTICATED=true",
  );
}

/** Says that the opt-out does nothing while a bearer token is configured. */
function warnIfOptOutIgnored(env: Env, logger: Logger): void {
  if (env.MCP_HTTP_ALLOW_UNAUTHENTICATED) {
    logger.warn(
      "MCP_HTTP_ALLOW_UNAUTHENTICATED=true is ignored: a bearer token is configured, and every request must present it",
    );
  }
}

/** The loud startup warning for an open endpoint. */
function warnUnauthenticated(env: Env, logger: Logger): void {
  logger.warn(
    { tier: env.ORCA_MCP_TIER, address: `${env.MCP_HTTP_HOST}:${env.MCP_HTTP_PORT}` },
    "HTTP AUTHENTICATION IS OFF (MCP_HTTP_ALLOW_UNAUTHENTICATED=true): anyone who can reach this address gets this tier, and the full tier runs commands on every paired machine. Use it only on a trusted private network.",
  );
}
