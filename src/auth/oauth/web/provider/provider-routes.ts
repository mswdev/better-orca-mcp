import type { Configuration } from "oidc-provider";
import { OAUTH_PATHS } from "../oauth-urls.js";

/**
 * Where the OAuth library would answer, and which of those places the server registers. The
 * library is a whole web application: it answers whatever path it is handed. It is handed a
 * request only through a route registered here, so every endpoint it has but the server does not
 * use (logout, user info, introspection, pushed requests, device flow, CIBA and others) answers
 * `404` before the library sees it.
 */

/**
 * Every endpoint path the library knows, each set under `/oauth/` so that none is left at a
 * library default. `Required` makes a library update that adds an endpoint fail to compile here
 * until it is placed.
 */
export const PROVIDER_ROUTE_PATHS = {
  authorization: OAUTH_PATHS.authorization,
  token: OAUTH_PATHS.token,
  registration: OAUTH_PATHS.registration,
  revocation: OAUTH_PATHS.revocation,
  jwks: OAUTH_PATHS.jwks,
  backchannel_authentication: "/oauth/backchannel",
  challenge: "/oauth/challenge",
  code_verification: "/oauth/device",
  credential: "/oauth/credential",
  device_authorization: "/oauth/device/auth",
  end_session: "/oauth/logout",
  introspection: "/oauth/introspect",
  pushed_authorization_request: "/oauth/par",
  userinfo: "/oauth/userinfo",
} as const satisfies Required<NonNullable<Configuration["routes"]>>;

/**
 * The resume step's last path segment: the library's interaction id, a 21-character nanoid
 * (`lib/actions/authorization/interactions.js`), allowed some slack.
 */
export const RESUME_SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** One library endpoint the server registers. */
export interface ProviderRoute {
  /** The method. */
  readonly method: "GET" | "POST";
  /** The exact path. */
  readonly path: string;
}

/**
 * The library endpoints the server passes on unchanged. The authorization endpoint and the
 * resume step go through their own checks first, and registration is registered only when on.
 */
export const PROVIDER_ROUTES: readonly ProviderRoute[] = [
  { method: "POST", path: PROVIDER_ROUTE_PATHS.token },
  { method: "POST", path: PROVIDER_ROUTE_PATHS.revocation },
  { method: "GET", path: PROVIDER_ROUTE_PATHS.jwks },
  { method: "GET", path: OAUTH_PATHS.authorizationServerMetadata },
];
