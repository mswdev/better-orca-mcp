import {
  type AdapterFactory,
  type Configuration,
  errors,
  type KoaContextWithOIDC,
} from "oidc-provider";
import type { Tier } from "../../../../policy/tier.js";
import type { OAuthKeys } from "../../oauth-keys.js";
import { OAUTH_PATHS, type OAuthUrls } from "../oauth-urls.js";
import type { RedirectAllowList } from "../redirect-allow-list.js";
import { tierScopesUpTo } from "../tier-scopes.js";
import { PROVIDER_ROUTE_PATHS } from "./provider-routes.js";

/**
 * The OAuth library's configuration (oidc-provider 9.16.1). Every default the library prints a
 * notice for is set here, so it writes nothing to the console. Library behaviour quoted below is
 * from its source at that version.
 */

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_DAY = 24 * 60 * SECONDS_PER_MINUTE;

/** Access tokens live ten minutes; a revoked grant is refused at once anyway. */
export const ACCESS_TOKEN_TTL_SECONDS = 10 * SECONDS_PER_MINUTE;
/** An authorization code must be exchanged within a minute. */
export const AUTHORIZATION_CODE_TTL_SECONDS = SECONDS_PER_MINUTE;
/** A sign-in in progress (login and consent page) lasts ten minutes. */
export const INTERACTION_TTL_SECONDS = 10 * SECONDS_PER_MINUTE;
/** The login session is short: every authorization asks for the password again anyway. */
export const SESSION_TTL_SECONDS = 5 * SECONDS_PER_MINUTE;
/** An approval lasts thirty days; then the operator approves the client again. */
export const GRANT_TTL_SECONDS = 30 * SECONDS_PER_DAY;
/** A refresh token lasts as long as an approval can; its grant ends it sooner. */
export const REFRESH_TOKEN_TTL_SECONDS = GRANT_TTL_SECONDS;
/**
 * The shortest time a fetched client metadata document is kept, whatever its `Cache-Control`
 * says (the library's default is 30 seconds). Hosted clients publish five minutes, shorter than
 * an access token, so most refreshes would fetch again; an hour means a client that changes its
 * own document is seen within the hour.
 */
export const MIN_DOCUMENT_CACHE_SECONDS = 60 * SECONDS_PER_MINUTE;
/** The longest time a fetched document is kept, the library's default. */
export const MAX_DOCUMENT_CACHE_SECONDS = SECONDS_PER_DAY;
/** The library's version of the client metadata document draft that this build implements. */
const CLIENT_METADATA_DOCUMENT_DRAFT = "draft-03";
/** The one account: the operator, who signs in with the operator password. */
export const OPERATOR_ACCOUNT_ID = "operator";

/** The function the library fetches client metadata documents with. */
export type DocumentFetch = NonNullable<Configuration["fetch"]>;

/** A ceiling the fetches take from (`RequestCeiling`). */
export interface FetchCeiling {
  /** Takes one slot; false when the window is full. */
  tryTake(): boolean;
}

/** Why a fetch past the ceiling fails; the library logs only that the fetch failed. */
const FETCH_CEILING_MESSAGE = "Too many client metadata documents fetched in the last minute";

/**
 * Puts the library's document fetches under a ceiling. Past it the fetch fails before any
 * connection, and the library treats the client as unknown (`lib/helpers/client_id_metadata_document.js`
 * turns a failed fetch into `invalid_client`). A cached document needs no fetch, so a client
 * whose document is cached keeps working while the ceiling is full.
 *
 * @param fetch - The fetch to limit; given the library's URL and options unchanged.
 * @param ceiling - The ceiling each fetch takes one slot from.
 * @returns The limited fetch.
 */
export function limitDocumentFetches(fetch: DocumentFetch, ceiling: FetchCeiling): DocumentFetch {
  return async (input, init) => {
    if (!ceiling.tryTake()) {
      throw new Error(FETCH_CEILING_MESSAGE);
    }
    return await fetch(input, init);
  };
}

/** What the configuration is built from. */
export interface ProviderSettings {
  /** The OAuth URLs. */
  readonly urls: OAuthUrls;
  /** The server tier: no higher tier scope exists for clients. */
  readonly serverTier: Tier;
  /** Cookie and signing keys. */
  readonly keys: OAuthKeys;
  /** The storage adapter (`createModelAdapterFactory`). */
  readonly adapter: AdapterFactory;
  /** The operator's redirect allow-list. */
  readonly redirects: RedirectAllowList;
  /** Hosts whose client metadata documents may be fetched. */
  readonly clientMetadataHosts: readonly string[];
  /** Whether clients may register themselves (`MCP_OAUTH_DYNAMIC_REGISTRATION`). */
  readonly dynamicRegistration: boolean;
  /** The page for library errors shown to a browser. */
  readonly renderError: NonNullable<Configuration["renderError"]>;
  /**
   * Fetches client metadata documents, under the fetch ceiling ({@link limitDocumentFetches}).
   * The library adds its own timeout and special-address guard to the options it passes.
   */
  readonly fetch: DocumentFetch;
}

/**
 * Builds the library configuration.
 *
 * @param settings - URLs, tier, keys, storage, allow-lists and switches.
 * @returns The configuration for `new Provider(urls.issuer, configuration)`.
 */
export function createProviderConfiguration(settings: ProviderSettings): Configuration {
  return {
    adapter: settings.adapter,
    cookies: { keys: [...settings.keys.cookieKeys] },
    jwks: settings.keys.jwks,
    routes: PROVIDER_ROUTE_PATHS,
    // DCR checks a registered `scope` against this list (lib/helpers/client_schema.js), and the
    // MCP SDK registers the advertised tier scopes, so they are listed besides offline_access.
    scopes: ["offline_access", ...tierScopesUpTo(settings.serverTier)],
    responseTypes: ["code"],
    pkce: { required: () => true },
    clientBasedCORS: () => false,
    renderError: settings.renderError,
    ...CLIENT_SETTINGS,
    ...TOKEN_SETTINGS,
    ...INTERACTION_SETTINGS,
    extraClientMetadata: registeredRedirectCheck(settings.redirects),
    features: featureSettings(settings),
    fetch: settings.fetch,
  };
}

/** Public clients only: no secrets and no client-authentication JWTs. */
const CLIENT_SETTINGS: Configuration = {
  clientAuthMethods: ["none"],
  clientDefaults: {
    // A metadata document that omits application_type would be "web", and the library matches
    // loopback redirects at any port only for native clients (lib/models/client.js). Claude
    // Code's document omits it and listens on a port it picks.
    application_type: "native",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  },
};

/** Token lifetimes, rotation and binding. */
const TOKEN_SETTINGS: Configuration = {
  ttl: {
    AccessToken: ACCESS_TOKEN_TTL_SECONDS,
    AuthorizationCode: AUTHORIZATION_CODE_TTL_SECONDS,
    IdToken: ACCESS_TOKEN_TTL_SECONDS,
    Interaction: INTERACTION_TTL_SECONDS,
    Session: SESSION_TTL_SECONDS,
    Grant: GRANT_TTL_SECONDS,
    RefreshToken: REFRESH_TOKEN_TTL_SECONDS,
  },
  rotateRefreshToken: true,
  // The default issues refresh tokens only for offline_access, which the library drops unless
  // the request also carries prompt=consent (lib/actions/authorization/check_scope.js).
  issueRefreshToken: (_context, client) => client.grantTypeAllowed("refresh_token"),
  // The default ends a resource-bound token with the five-minute login session
  // (lib/helpers/defaults.js), and the token lookup refuses such a token.
  expiresWithSession: () => false,
};

/** The login and consent page of ours, for the one operator account. */
const INTERACTION_SETTINGS: Configuration = {
  interactions: { url: () => OAUTH_PATHS.interaction },
  findAccount: (_context, accountId) =>
    accountId === OPERATOR_ACCOUNT_ID
      ? { accountId, claims: () => ({ sub: accountId }) }
      : undefined,
  // Only the grant the page just made, never one the login session remembers (the default,
  // session.grantIdFor(client)), so every authorization shows the password page.
  loadExistingGrant: (context: KoaContextWithOIDC) => {
    const grantId = context.oidc.result?.consent?.grantId;
    return grantId === undefined ? undefined : context.oidc.provider.Grant.find(grantId);
  },
};

/**
 * Refuses a registration naming a redirect URI outside the allow-list. The library calls the
 * validator for every client it builds, so it acts only on registration requests; a metadata
 * document client is checked by `allowClient` instead.
 */
function registeredRedirectCheck(
  redirects: RedirectAllowList,
): Configuration["extraClientMetadata"] {
  return {
    properties: ["redirect_uris"],
    validator: (context, _key, value) => {
      if (context?.oidc?.route !== "registration") {
        return;
      }
      const isAllowed =
        Array.isArray(value) &&
        value.every((uri) => typeof uri === "string") &&
        redirects.allowsEvery(value);
      if (!isAllowed) {
        throw new errors.InvalidRedirectUri("a redirect URI is not on this server's allow-list");
      }
    },
  };
}

/** Which library features are on, and how. */
function featureSettings(settings: ProviderSettings): Configuration["features"] {
  return {
    devInteractions: { enabled: false },
    pushedAuthorizationRequests: { enabled: false },
    userinfo: { enabled: false },
    rpInitiatedLogout: { enabled: false },
    introspection: { enabled: false },
    dPoP: { enabled: false },
    // A public client may revoke only its own tokens; for another's the answer is the same
    // success, so tokens cannot be probed (the library's default policy, set to stay quiet).
    revocation: {
      enabled: true,
      allowedPolicy: (_context, client, token) => token.clientId === client.clientId,
    },
    registration: {
      enabled: settings.dynamicRegistration,
      initialAccessToken: false,
      issueRegistrationAccessToken: false,
    },
    clientIdMetadataDocument: clientMetadataDocumentSettings(settings),
    resourceIndicators: resourceSettings(settings),
  };
}

/** Client metadata documents: fetched only from allowed hosts, used only with an allowed redirect. */
function clientMetadataDocumentSettings(settings: ProviderSettings) {
  const hosts = new Set(settings.clientMetadataHosts);
  return {
    enabled: true,
    ack: CLIENT_METADATA_DOCUMENT_DRAFT,
    cacheDuration: { min: MIN_DOCUMENT_CACHE_SECONDS, max: MAX_DOCUMENT_CACHE_SECONDS },
    // Refuses before any DNS lookup or connection; the library's own address check runs only
    // after it has connected (lib/helpers/fetch_request.js).
    allowFetch: (_context: KoaContextWithOIDC, clientId: string) => {
      const url = URL.parse(clientId);
      return url?.protocol === "https:" && url.port === "" && hosts.has(url.hostname);
    },
    allowClient: (_context: KoaContextWithOIDC, client: { redirectUris?: readonly string[] }) =>
      (client.redirectUris ?? []).some((uri) => settings.redirects.allows(uri)),
  };
}

/** The one resource, `<origin>/mcp`, with the tier scopes as its scopes and opaque tokens. */
function resourceSettings(settings: ProviderSettings) {
  const { resource } = settings.urls;
  return {
    enabled: true,
    defaultResource: () => resource,
    useGrantedResource: () => true,
    getResourceServerInfo: (_context: KoaContextWithOIDC, indicator: string) => {
      if (indicator !== resource) {
        throw new errors.InvalidTarget();
      }
      return {
        scope: tierScopesUpTo(settings.serverTier).join(" "),
        accessTokenFormat: "opaque" as const,
        accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
      };
    },
  };
}
