import type { EventEmitter } from "node:events";
import type { DatabaseSync } from "node:sqlite";
import Provider, { type AdapterFactory, type errors } from "oidc-provider";
import type { Logger } from "pino";
import type { TrustedProxyRange } from "../../../../config/trusted-proxies.js";
import type { Tier } from "../../../../policy/tier.js";
import {
  ClientSourceResolver,
  RequestSourceContext,
} from "../../../../transport/http/client-source.js";
import type { HttpRoute, HttpRouteHandler } from "../../../../transport/routes.js";
import { findLiveAccessToken } from "../../access-token-lookup.js";
import { clientHoldsGrant } from "../../grant-records.js";
import { createModelAdapterFactory, type RefreshCeiling } from "../../model-adapter.js";
import type { OAuthKeys } from "../../oauth-keys.js";
import { MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT } from "../../storage-limits.js";
import {
  type DocumentFetch,
  limitDocumentFetches,
  RememberedDocuments,
} from "../document-fetches.js";
import { OAuthAuthenticator } from "../oauth-authenticator.js";
import { OAUTH_PATHS, type OAuthUrls, oauthUrlsFor } from "../oauth-urls.js";
import { OperatorLogin } from "../operator-login.js";
import { protectedResourceMetadataRoutes } from "../protected-resource-metadata.js";
import { RedirectAllowList } from "../redirect-allow-list.js";
import { writeOAuthRefusal } from "../request-body.js";
import {
  type CeilingRefusal,
  ceilingForCurrentSource,
  MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE,
  MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
  MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
  MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
  MAX_REFRESHES_PER_GRANT_PER_MINUTE,
  MAX_REFRESHES_PER_MINUTE,
  SourceCeiling,
} from "../request-ceiling.js";
import { createAuthorizationHandler, createResumeHandler } from "./authorization-request.js";
import { InteractionFormGuard } from "./form-token.js";
import { InteractionPages } from "./interaction-handlers.js";
import { renderLibraryError } from "./interaction-page.js";
import { createProviderConfiguration } from "./provider-configuration.js";
import { createProviderHandler } from "./provider-mount.js";
import { PROVIDER_ROUTES, RESUME_SEGMENT_PATTERN } from "./provider-routes.js";

/**
 * Assembles the OAuth authorization server: the library, its routes, the login and consent
 * page, the protected resource metadata and the authenticator for `/mcp`. The caller registers
 * the routes in the HTTP transport's route table and puts the authenticator first in the chain.
 */

const HTTP_TOO_MANY_REQUESTS = 429;

/** Why a registration is refused by a ceiling: its source's own, or the server-wide one. */
const REGISTRATION_REFUSALS: Readonly<Record<CeilingRefusal, string>> = {
  source: "Too many clients registered from your address in the last minute; try again later",
  server: "Too many clients registered on this server in the last minute; try again later",
};

/** The library refusals worth a log line, by event. */
const REFUSAL_EVENTS = [
  "authorization.error",
  "grant.error",
  "revocation.error",
  "registration_create.error",
  "discovery.error",
  "jwks.error",
] as const;

/** What the OAuth server is built from. */
export interface OAuthServerOptions {
  /** `MCP_PUBLIC_URL`. */
  readonly publicUrl: string;
  /** The server tier. */
  readonly serverTier: Tier;
  /** The open OAuth database. */
  readonly database: DatabaseSync;
  /** Cookie and signing keys (`loadOrCreateOAuthKeys`). */
  readonly keys: OAuthKeys;
  /** `MCP_OAUTH_OPERATOR_PASSWORD`. */
  readonly operatorPassword: string;
  /** `MCP_OAUTH_REDIRECT_URIS`, added to the defaults. */
  readonly redirectUris?: readonly string[];
  /** Hosts whose client metadata documents may be fetched. */
  readonly clientMetadataHosts: readonly string[];
  /** `MCP_OAUTH_DYNAMIC_REGISTRATION`. */
  readonly dynamicRegistration: boolean;
  /**
   * `MCP_HTTP_TRUSTED_PROXIES`: the proxies whose `X-Forwarded-For` names a sign-in's source.
   * None by default, so every request is counted by its connection's own address.
   */
  readonly trustedProxies?: readonly TrustedProxyRange[];
  /** The server's logger. */
  readonly logger: Logger;
  /**
   * The storage adapter; `createModelAdapterFactory` over `database` when unset. Tests wrap it
   * to see which models the library reaches.
   */
  readonly adapter?: AdapterFactory;
  /** Fetches client metadata documents; the global `fetch` (the library's default) when unset. */
  readonly fetch?: DocumentFetch;
  /** The clock, in milliseconds since the epoch. */
  readonly now?: () => number;
}

/** The assembled server. */
export interface OAuthServer {
  /** Every route to register, and no other. */
  readonly routes: readonly HttpRoute[];
  /** The authenticator for `/mcp`. */
  readonly authenticator: OAuthAuthenticator;
}

/**
 * Builds the OAuth server.
 *
 * @param options - Public URL, tier, storage, keys, password, allow-lists, switches and logger.
 * @returns Its routes and its authenticator.
 * @throws Error when the keys hold no cookie key.
 */
export function createOAuthServer(options: OAuthServerOptions): OAuthServer {
  const urls = oauthUrlsFor(options.publicUrl);
  const redirects = new RedirectAllowList(options.redirectUris);
  const sources = new ClientSourceResolver(options.trustedProxies);
  // Every route runs knowing its request's source, so that a metadata document fetch, which may
  // start at any route that looks a client up, is counted against that source.
  const requestSources = new RequestSourceContext(sources);
  const provider = createProvider(options, { urls, redirects }, requestSources);
  const now = options.now ?? Date.now;
  const library: ConfiguredLibrary = { provider, urls, redirects, sources };
  return {
    routes: requestSources.wrapRoutes([
      ...libraryRoutes(libraryHandlers(library, options)),
      ...interactionRoutes(library, options),
      ...protectedResourceMetadataRoutes(urls, options.serverTier),
    ]),
    authenticator: new OAuthAuthenticator({
      lookup: (token) => findLiveAccessToken(options.database, token, now()),
      urls,
      serverTier: options.serverTier,
    }),
  };
}

/** The configured library with what its routes check against. */
interface ConfiguredLibrary {
  readonly provider: Provider;
  readonly urls: OAuthUrls;
  readonly redirects: RedirectAllowList;
  /** Decides which source a request came from, for the sign-in limits. */
  readonly sources: ClientSourceResolver;
}

/** The handlers of the library's routes: passed on, or checked first. */
function libraryHandlers(library: ConfiguredLibrary, options: OAuthServerOptions): LibraryHandlers {
  const { provider, urls, redirects, sources } = library;
  const forward = createProviderHandler(provider, urls.origin);
  const now = options.now ?? Date.now;
  const limits = {
    perSource: MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
    perServer: MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
  };
  const authorize = createAuthorizationHandler({
    provider,
    forward,
    redirects,
    ceiling: new SourceCeiling(limits, now),
    sourceOf: (request) => sources.sourceOf(request),
    serverTier: options.serverTier,
    origin: urls.origin,
  });
  const resume = createResumeHandler(provider, forward, urls.origin);
  return { forward, authorize, resume, register: registrationHandler(options, forward, sources) };
}

/** The global `fetch`, as the library's default calls it (`lib/helpers/defaults.js`). */
const globalFetch: DocumentFetch = (input, init) => globalThis.fetch(input, init);

/**
 * The library's document fetch, under the fetch ceiling and with the memory of good answers, on
 * one clock. Each fetch is counted against the source of the request it runs for, and a fetch
 * with no request against one shared key. The memory keeps the documents of clients that hold a
 * grant in the store before any other.
 */
function limitedDocumentFetch(
  options: OAuthServerOptions,
  requestSources: RequestSourceContext,
): DocumentFetch {
  const now = options.now ?? Date.now;
  const isApproved = (url: string) => clientHoldsGrant(options.database, url, now());
  const limits = {
    perSource: MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
    perServer: MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE,
  };
  const currentSource = () => requestSources.sourceOfCurrentRequest();
  return limitDocumentFetches(options.fetch ?? globalFetch, {
    ceiling: ceilingForCurrentSource(new SourceCeiling(limits, now), currentSource),
    memory: new RememberedDocuments({ now, isApproved }),
  });
}

/** The library, configured, trusting the forwarding headers the mount pins. */
function createProvider(
  options: OAuthServerOptions,
  { urls, redirects }: { readonly urls: OAuthUrls; readonly redirects: RedirectAllowList },
  requestSources: RequestSourceContext,
): Provider {
  const configuration = createProviderConfiguration({
    urls,
    serverTier: options.serverTier,
    keys: options.keys,
    adapter: options.adapter ?? createOAuthStorageAdapter(options),
    redirects,
    clientMetadataHosts: options.clientMetadataHosts,
    dynamicRegistration: options.dynamicRegistration,
    renderError: renderLibraryError,
    fetch: limitedDocumentFetch(options, requestSources),
  });
  const provider = new Provider(urls.issuer, configuration);
  provider.proxy = true;
  reportLibraryEvents(provider, options.logger);
  return provider;
}

/** What the server's storage adapter is built from: part of {@link OAuthServerOptions}. */
export type OAuthStorageOptions = Pick<OAuthServerOptions, "database" | "now" | "logger">;

/**
 * The storage adapter the server gives the library, unless a test gives its own: the model
 * adapters over the database, with each grant's ceiling on refreshes
 * (`MAX_REFRESHES_PER_GRANT_PER_MINUTE`), logging a grant revoked for using up its refreshes or
 * because two requests used one of its codes or refresh tokens at once. The library logs every
 * other revocation itself (`grant.revoked`, see {@link reportLibraryEvents}).
 *
 * @param options - The database, the clock and the logger.
 * @returns The factory for the library's `adapter` option.
 */
export function createOAuthStorageAdapter(options: OAuthStorageOptions): AdapterFactory {
  const { logger } = options;
  return createModelAdapterFactory({
    database: options.database,
    now: options.now,
    refreshCeiling: refreshCeiling(options.now ?? Date.now),
    onRefreshBoundReached: (grantId) =>
      logger.warn(
        { grantId, refreshes: MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT },
        "OAuth grant used up its refreshes; revoking it, so its client must be approved again",
      ),
    onConcurrentReplay: (grantId, model) =>
      logger.warn(
        { grantId, model },
        "OAuth grant revoked: two requests used one code or token at once",
      ),
  });
}

/** Each grant's ceiling on refreshes, counted per grant id. */
function refreshCeiling(now: () => number): RefreshCeiling {
  const limits = {
    perSource: MAX_REFRESHES_PER_GRANT_PER_MINUTE,
    perServer: MAX_REFRESHES_PER_MINUTE,
  };
  const ceiling = new SourceCeiling(limits, now);
  return { tryTake: (grantId) => ceiling.tryTake(grantId) === undefined };
}

/**
 * Logs what the library reports, through the server's redacting logger. Listening to `error`
 * also stops Koa from printing errors to the console itself.
 *
 * @param provider - The library, as the event emitter it is: its typings list its own events
 *   only, and Koa's `error` and a loop over event names need the plain emitter.
 * @param logger - The server's logger.
 */
export function reportLibraryEvents(provider: EventEmitter, logger: Logger): void {
  provider.on("error", (error: Error) => logger.error({ err: error }, "OAuth request failed"));
  provider.on("server_error", (_context: unknown, error: Error) =>
    logger.error({ err: error }, "OAuth server error"),
  );
  provider.on("grant.revoked", (_context: unknown, grantId: string) =>
    logger.warn({ grantId }, "OAuth grant revoked"),
  );
  for (const event of REFUSAL_EVENTS) {
    provider.on(event, (_context: unknown, error: errors.OIDCProviderError) =>
      logger.info(
        { event, error: error.error, description: error.error_description },
        "OAuth request refused",
      ),
    );
  }
}

/** The handlers of the library's routes. */
interface LibraryHandlers {
  /** Passes a request on unchanged. */
  readonly forward: HttpRouteHandler;
  /** The checked authorization endpoint. */
  readonly authorize: HttpRouteHandler;
  /** The checked resume step. */
  readonly resume: HttpRouteHandler;
  /** Registration, when it is on. */
  readonly register: HttpRouteHandler | undefined;
}

/** The library routes, the checked authorization endpoint and resume step and, when on, registration. */
function libraryRoutes(handlers: LibraryHandlers): HttpRoute[] {
  const routes: HttpRoute[] = PROVIDER_ROUTES.map((route) => ({
    ...route,
    handler: handlers.forward,
  }));
  routes.push(
    { method: "GET", path: OAUTH_PATHS.authorization, handler: handlers.authorize },
    {
      method: "GET",
      path: OAUTH_PATHS.authorization,
      segmentPattern: RESUME_SEGMENT_PATTERN,
      handler: handlers.resume,
    },
  );
  if (handlers.register !== undefined) {
    routes.push({ method: "POST", path: OAUTH_PATHS.registration, handler: handlers.register });
  }
  return routes;
}

/**
 * Registration under its own ceilings, per source and server-wide, or `undefined` when
 * registration is off.
 */
function registrationHandler(
  options: OAuthServerOptions,
  forward: HttpRouteHandler,
  sources: ClientSourceResolver,
): HttpRouteHandler | undefined {
  if (!options.dynamicRegistration) {
    return undefined;
  }
  const limits = {
    perSource: MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
    perServer: MAX_NEW_REGISTRATIONS_PER_MINUTE,
  };
  const ceiling = new SourceCeiling(limits, options.now ?? Date.now);
  return async (request, response) => {
    const refusal = ceiling.tryTake(sources.sourceOf(request));
    if (refusal !== undefined) {
      const description = REGISTRATION_REFUSALS[refusal];
      writeOAuthRefusal(response, { status: HTTP_TOO_MANY_REQUESTS, description });
      return;
    }
    await forward(request, response);
  };
}

/** The login and consent page's two routes. */
function interactionRoutes(library: ConfiguredLibrary, options: OAuthServerOptions): HttpRoute[] {
  const pages = createInteractionPages(library, options);
  return [
    {
      method: "GET",
      path: OAUTH_PATHS.interaction,
      handler: (request, response) => pages.show(request, response),
    },
    {
      method: "POST",
      path: OAUTH_PATHS.interaction,
      handler: (request, response) => pages.submit(request, response),
    },
  ];
}

/** The page's handlers, with the operator login and a form guard keyed by the cookie key. */
function createInteractionPages(
  { provider, urls, sources }: ConfiguredLibrary,
  options: OAuthServerOptions,
): InteractionPages {
  const [cookieKey] = options.keys.cookieKeys;
  if (cookieKey === undefined) {
    throw new Error("The OAuth keys hold no cookie key");
  }
  const { database, operatorPassword: password, now } = options;
  return new InteractionPages({
    provider,
    login: new OperatorLogin({ database, password, now }),
    guard: new InteractionFormGuard(cookieKey, urls.issuer),
    urls,
    serverTier: options.serverTier,
    database,
    logger: options.logger,
    sourceOf: (request) => sources.sourceOf(request),
  });
}
