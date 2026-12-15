import type { DatabaseSync } from "node:sqlite";
import type { Logger } from "pino";
import type { DataLayout } from "../../../../config/data-layout.js";
import type { Env } from "../../../../config/env.js";
import { isLoopbackHost } from "../../../../config/oauth-settings.js";
import type { RequestAuthenticator } from "../../../../transport/authenticator.js";
import type { HttpRoute } from "../../../../transport/routes.js";
import { openOAuthDatabase } from "../../oauth-database.js";
import { loadOrCreateOAuthKeys } from "../../oauth-keys.js";
import { sweepOAuthRecords } from "../../record-sweep.js";
import { createOAuthServer } from "./oauth-server.js";

const SWEEP_INTERVAL_MINUTES = 15;
const MILLISECONDS_PER_MINUTE = 60_000;

/** How often the OAuth store is swept of expired records and unused registrations. */
export const OAUTH_SWEEP_INTERVAL_MS = SWEEP_INTERVAL_MINUTES * MILLISECONDS_PER_MINUTE;

/** Runs a task every interval; returns what stops it. */
export type RepeatingTimer = (task: () => void, intervalMs: number) => () => void;

/** The settings the OAuth server reads, validated by `loadEnv`. */
export type OAuthEnv = Pick<
  Env,
  | "MCP_PUBLIC_URL"
  | "MCP_OAUTH_OPERATOR_PASSWORD"
  | "MCP_OAUTH_REDIRECT_URIS"
  | "MCP_OAUTH_CLIENT_METADATA_HOSTS"
  | "MCP_OAUTH_DYNAMIC_REGISTRATION"
  | "MCP_HTTP_TRUSTED_PROXIES"
  | "MCP_HTTP_HOST"
  | "ORCA_MCP_TIER"
>;

/** What the OAuth service is opened with. */
export interface OAuthServiceOptions {
  /** The configuration; OAuth's required settings must be present. */
  readonly env: OAuthEnv;
  /** Where the database and key files live (`<data>/oauth/`). */
  readonly dataLayout: DataLayout;
  /** The server's redacting logger. */
  readonly logger: Logger;
  /** Repeats the sweep; `setInterval`, not holding the process open, by default. */
  readonly repeat?: RepeatingTimer;
}

/** The running OAuth server, as the HTTP transport mounts it. */
export interface OAuthService {
  /** Every route to register. */
  readonly routes: readonly HttpRoute[];
  /** The authenticator for `/mcp`, first in the chain. */
  readonly authenticator: RequestAuthenticator;
  /** Stops the sweep, then closes the database. Call it after the transport has closed. */
  close(): void;
}

/**
 * Opens the OAuth store and keys under the data directory (both created 0600 when missing),
 * builds the OAuth server, sweeps the store once and then every {@link OAUTH_SWEEP_INTERVAL_MS}.
 *
 * @param options - Configuration, data layout, logger and, for tests, the timer.
 * @returns The routes, the authenticator, and what closes them.
 * @throws Error when a required setting is missing or the store or keys cannot be opened.
 */
export async function openOAuthService(options: OAuthServiceOptions): Promise<OAuthService> {
  const { env, dataLayout, logger } = options;
  const settings = requireOAuthSettings(env);
  warnIfSourcesAreShared(env, settings.publicUrl, logger);
  const keys = await loadOrCreateOAuthKeys(dataLayout.oauthKeys);
  const database = openOAuthDatabase(dataLayout.oauthDatabase);
  const server = createOAuthServer({ ...settings, ...serverSwitches(env), database, keys, logger });
  const stopSweep = scheduleSweep(database, logger, options.repeat ?? repeatUnreferenced);
  return {
    routes: server.routes,
    authenticator: server.authenticator,
    close: () => {
      stopSweep();
      database.close();
    },
  };
}

/** The tier, allow-lists and registration switch, from the configuration. */
function serverSwitches(env: OAuthEnv) {
  return {
    serverTier: env.ORCA_MCP_TIER,
    clientMetadataHosts: env.MCP_OAUTH_CLIENT_METADATA_HOSTS,
    dynamicRegistration: env.MCP_OAUTH_DYNAMIC_REGISTRATION,
    trustedProxies: env.MCP_HTTP_TRUSTED_PROXIES,
    ...(env.MCP_OAUTH_REDIRECT_URIS === undefined
      ? {}
      : { redirectUris: env.MCP_OAUTH_REDIRECT_URIS }),
  };
}

/**
 * The startup warning {@link warnIfSourcesAreShared} logs: with no trusted proxy, sign-in limits
 * count every request by its connection's address.
 */
export const SHARED_SOURCES_WARNING =
  "MCP_HTTP_TRUSTED_PROXIES is unset: sign-in limits count every request by its connection's address. Behind a reverse proxy every request has the proxy's address, so all clients share one source and a stranger's wrong passwords lock your sign-in too; list the proxy's address in MCP_HTTP_TRUSTED_PROXIES.";

/**
 * Says, at startup, that every sign-in will be counted under its connection's own address when
 * no proxy is trusted and clients may come through one: when the listener is reachable from other
 * machines, or the public URL is not this machine's (the server speaks plain HTTP, so an https
 * public URL means a proxy in front, perhaps on this host). Behind a proxy every request has the
 * proxy's address, so all clients share one source, and a stranger's wrong passwords lock the
 * operator out with them.
 */
function warnIfSourcesAreShared(env: OAuthEnv, publicUrl: string, logger: Logger): void {
  const isLocalOnly =
    isLoopbackListener(env.MCP_HTTP_HOST) && isLoopbackHost(new URL(publicUrl).hostname);
  if (env.MCP_HTTP_TRUSTED_PROXIES.length > 0 || isLocalOnly) {
    return;
  }
  logger.warn({ address: env.MCP_HTTP_HOST }, SHARED_SOURCES_WARNING);
}

/** Whether a listen address can only be reached from this machine. */
function isLoopbackListener(host: string): boolean {
  return isLoopbackHost(host.includes(":") ? `[${host}]` : host);
}

/** The public URL and password; `loadEnv` already refuses OAuth without them. */
function requireOAuthSettings(env: OAuthEnv): { publicUrl: string; operatorPassword: string } {
  const publicUrl = env.MCP_PUBLIC_URL;
  const operatorPassword = env.MCP_OAUTH_OPERATOR_PASSWORD;
  if (publicUrl === undefined || operatorPassword === undefined) {
    throw new Error("OAuth needs MCP_PUBLIC_URL and MCP_OAUTH_OPERATOR_PASSWORD");
  }
  return { publicUrl, operatorPassword };
}

/** Sweeps now and then on every tick. A failed sweep is logged and tried again next time. */
function scheduleSweep(database: DatabaseSync, logger: Logger, repeat: RepeatingTimer) {
  const sweep = () => {
    try {
      const removed = sweepOAuthRecords(database, Date.now());
      logger.debug(removed, "Swept the OAuth store");
    } catch (error) {
      logger.error({ err: error }, "The OAuth store sweep failed; it runs again later");
    }
  };
  sweep();
  return repeat(sweep, OAUTH_SWEEP_INTERVAL_MS);
}

/** `setInterval` that does not keep the process alive on its own. */
function repeatUnreferenced(task: () => void, intervalMs: number): () => void {
  const timer = setInterval(task, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
