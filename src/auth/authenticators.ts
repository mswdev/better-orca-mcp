import type { Logger } from "pino";
import type { Env } from "../config/env.js";
import type { RequestAuthenticator } from "../transport/authenticator.js";
import { BearerAuthenticator } from "./bearer.js";
import { UnauthenticatedAuthenticator } from "./unauthenticated.js";

/**
 * Builds the HTTP authenticators the configuration asks for, in the order the transport tries
 * them. OAuth goes first: its `401` challenge points clients at the protected-resource metadata,
 * and the chain answers with the first authenticator's challenge.
 *
 * - `MCP_OAUTH_ENABLED=true`: the OAuth authenticator, then the bearer authenticator if a token
 *   is also configured. `MCP_HTTP_ALLOW_UNAUTHENTICATED` is then ignored, with a warning: an
 *   authenticator that accepts every request never joins a chain with OAuth.
 * - `MCP_HTTP_BEARER_TOKEN`: the bearer authenticator. `MCP_HTTP_ALLOW_UNAUTHENTICATED` is then
 *   ignored, with a warning.
 * - Otherwise `MCP_HTTP_ALLOW_UNAUTHENTICATED=true`: every request is accepted, with a loud
 *   warning.
 *
 * @param env - The validated configuration.
 * @param logger - Receives the warnings.
 * @param oauth - The OAuth server's authenticator; required when `MCP_OAUTH_ENABLED=true`.
 * @returns At least one authenticator.
 * @throws Error when OAuth is on but no OAuth authenticator was given, or no scheme is configured.
 */
export function createAuthenticators(
  env: Env,
  logger: Logger,
  oauth?: RequestAuthenticator,
): RequestAuthenticator[] {
  if (env.MCP_OAUTH_ENABLED) {
    return oauthChain(env, logger, oauth);
  }
  if (env.MCP_HTTP_BEARER_TOKEN !== undefined) {
    warnIfOptOutIgnored(env, logger, "a bearer token is configured");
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

/** OAuth first, then the static bearer token if one is configured; never the open opt-out. */
function oauthChain(
  env: Env,
  logger: Logger,
  oauth: RequestAuthenticator | undefined,
): RequestAuthenticator[] {
  if (oauth === undefined) {
    throw new Error("MCP_OAUTH_ENABLED=true, but the OAuth server was not started");
  }
  warnIfOptOutIgnored(env, logger, "OAuth is on");
  const token = env.MCP_HTTP_BEARER_TOKEN;
  return token === undefined ? [oauth] : [oauth, new BearerAuthenticator(token, env.ORCA_MCP_TIER)];
}

/** Says that the opt-out does nothing while a scheme that checks every request is on. */
function warnIfOptOutIgnored(env: Env, logger: Logger, reason: string): void {
  if (env.MCP_HTTP_ALLOW_UNAUTHENTICATED) {
    logger.warn(
      `MCP_HTTP_ALLOW_UNAUTHENTICATED=true is ignored: ${reason}, and every request must present a valid token`,
    );
  }
}

/**
 * The loud startup warning for an open endpoint. It names the tier anyone who can reach the
 * address gets, and whether `orca_execute` (one call running many Orca calls) is on.
 */
function warnUnauthenticated(env: Env, logger: Logger): void {
  const tier = env.ORCA_MCP_TIER;
  const execute = env.ORCA_MCP_EXECUTE ? "on" : "off";
  logger.warn(
    {
      tier,
      execute: env.ORCA_MCP_EXECUTE,
      address: `${env.MCP_HTTP_HOST}:${env.MCP_HTTP_PORT}`,
    },
    `HTTP AUTHENTICATION IS OFF (MCP_HTTP_ALLOW_UNAUTHENTICATED=true): anyone who can reach this address gets the ${tier} tier, with orca_execute ${execute} (ORCA_MCP_EXECUTE), and the full tier runs commands on every paired machine. Use it only on a trusted private network.`,
  );
}
