import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import { errors } from "oidc-provider";
import type { Tier } from "../../../../policy/tier.js";
import type { HttpRouteHandler } from "../../../../transport/routes.js";
import { type HtmlPage, writeHtmlPage } from "../html-response.js";
import type { RedirectAllowList } from "../redirect-allow-list.js";
import type { SourceCeiling } from "../request-ceiling.js";
import { tierScopesUpTo } from "../tier-scopes.js";
import { messagePage } from "./interaction-page.js";

/**
 * The checks an authorization request passes before the OAuth library sees it, in this order:
 *
 * 1. its redirect URI is on the operator's allow-list (the library checks it only against the
 *    client's own list);
 * 2. the ceilings on new authorizations, for the request's source and server-wide, have room, so
 *    a flood cannot evict a sign-in in progress or make the server fetch metadata documents
 *    without end, and one source cannot use up the server-wide ceiling alone;
 * 3. the client is known: a registered client, or a metadata document from an allowed host;
 * 4. it asks for at least one tier the operator could give it. A client that asks for none (or
 *    only `offline_access`) is given every tier it may have, so that the page always offers a
 *    choice and the token always names a tier.
 *
 * The resume step, where the browser returns after the page, is passed on only for a sign-in the
 * page has decided.
 */

const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;

/** What the checks need. */
export interface AuthorizationCheckOptions {
  /** The OAuth library, which resolves clients. */
  readonly provider: Provider;
  /** Passes the request on to the library. */
  readonly forward: HttpRouteHandler;
  /** The operator's redirect allow-list. */
  readonly redirects: RedirectAllowList;
  /** The ceilings on new authorizations, per source and server-wide. */
  readonly ceiling: SourceCeiling;
  /** The source a request came from (`ClientSourceResolver.sourceOf`). */
  readonly sourceOf: (request: IncomingMessage) => string;
  /** The server tier. */
  readonly serverTier: Tier;
  /** The public origin, to parse request targets against. */
  readonly origin: URL;
}

/** The path separator before the resume step's interaction id. */
const SEGMENT_SEPARATOR = "/";

/** What the checks look at: the query and the request's source. */
interface AuthorizationRequest {
  readonly query: URLSearchParams;
  readonly source: string;
}

/** A refusal page, or the query to hand on. */
type Decision = { readonly refusal: HtmlPage } | { readonly query: URLSearchParams };

/**
 * Builds the handler of `GET /oauth/authorize`.
 *
 * @param options - Library, allow-list, ceiling, server tier and origin.
 * @returns A handler that refuses with a page or passes the request on, scope completed.
 */
export function createAuthorizationHandler(options: AuthorizationCheckOptions): HttpRouteHandler {
  return async (request, response) => {
    const url = new URL(request.url ?? "", options.origin);
    const source = options.sourceOf(request);
    const decision = await decide({ query: url.searchParams, source }, options);
    if ("refusal" in decision) {
      writeHtmlPage(response, decision.refusal);
      return;
    }
    request.url = `${url.pathname}?${decision.query.toString()}`;
    await options.forward(request, response);
  };
}

/**
 * Builds the handler of `GET /oauth/authorize/<interaction id>`. The library re-runs a sign-in
 * that is resumed before the page decided it, replacing its interaction with a new one
 * (`lib/actions/authorization/resume.js`): a writer outside the ceiling, which could keep the
 * interaction store full and evict a sign-in in progress. Only a decided sign-in is passed on.
 *
 * @param provider - The OAuth library, which finds interactions.
 * @param forward - Passes the request on to the library.
 * @param origin - The public origin, to parse request targets against.
 * @returns A handler that refuses with a page or passes the request on.
 */
export function createResumeHandler(
  provider: Provider,
  forward: HttpRouteHandler,
  origin: URL,
): HttpRouteHandler {
  return async (request, response) => {
    const path = new URL(request.url ?? "", origin).pathname;
    const interactionId = path.slice(path.lastIndexOf(SEGMENT_SEPARATOR) + 1);
    const interaction = await provider.Interaction.find(interactionId);
    if (interaction?.result === undefined) {
      const message =
        "This sign-in has not been decided, or has expired. Start again from your client.";
      writeHtmlPage(response, messagePage(HTTP_BAD_REQUEST, "Sign-in not decided", message));
      return;
    }
    await forward(request, response);
  };
}

/** Runs the checks in order. */
async function decide(
  { query, source }: AuthorizationRequest,
  options: AuthorizationCheckOptions,
): Promise<Decision> {
  const entryRefusal = checkEntry({ redirectUri: query.get("redirect_uri"), source }, options);
  if (entryRefusal !== undefined) {
    return entryRefusal;
  }
  const offerable = await offerableTierScopes(query.get("client_id"), options);
  if (offerable === undefined) {
    return refuse(
      HTTP_BAD_REQUEST,
      "Unknown client",
      "This client is not registered here, or its metadata document could not be used.",
    );
  }
  if (offerable.length === 0) {
    return refuse(
      HTTP_BAD_REQUEST,
      "No tier to give",
      "This client may not be given any tier on this server.",
    );
  }
  return { query: withTierRequested(query, offerable) };
}

/**
 * The checks that need no lookup: the redirect URI, then the ceilings, which are taken only by a
 * request whose redirect URI is allowed. `undefined` to go on.
 */
function checkEntry(
  { redirectUri, source }: { readonly redirectUri: string | null; readonly source: string },
  options: AuthorizationCheckOptions,
): Decision | undefined {
  if (redirectUri === null || !options.redirects.allows(redirectUri)) {
    return refuse(
      HTTP_BAD_REQUEST,
      "Redirect not allowed",
      "This client asked to return to an address that this server does not allow.",
    );
  }
  const refusal = options.ceiling.tryTake(source);
  if (refusal !== undefined) {
    const where = refusal === "source" ? "from your address" : "on this server";
    return refuse(
      HTTP_TOO_MANY_REQUESTS,
      "Too many sign-ins",
      `Too many sign-ins were started ${where} in the last minute. Wait a minute and start again from your client.`,
    );
  }
  return undefined;
}

/**
 * The tier scopes this client may be given: those up to the server tier, and, when the client
 * declares a `scope` of its own, only those in it (the library refuses any other).
 * `undefined` when the client is unknown or not allowed.
 */
async function offerableTierScopes(
  clientId: string | null,
  options: AuthorizationCheckOptions,
): Promise<string[] | undefined> {
  const client = clientId === null ? undefined : await findClient(options.provider, clientId);
  if (client === undefined) {
    return undefined;
  }
  const declared = client.scope?.split(" ");
  const tierScopes = tierScopesUpTo(options.serverTier);
  return declared === undefined
    ? tierScopes
    : tierScopes.filter((scope) => declared.includes(scope));
}

/** The client, or `undefined` when the library refuses it; storage failures still throw. */
async function findClient(provider: Provider, clientId: string) {
  try {
    return await provider.Client.find(clientId);
  } catch (error) {
    if (error instanceof errors.OIDCProviderError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The query with every offerable tier scope added when it asks for none of them. A query with
 * the scope parameter twice is left as it is, for the library to refuse.
 */
function withTierRequested(query: URLSearchParams, offerable: readonly string[]): URLSearchParams {
  const scopes = query.getAll("scope");
  const requested = (scopes[0] ?? "").split(" ").filter((scope) => scope.length > 0);
  if (scopes.length > 1 || requested.some((scope) => offerable.includes(scope))) {
    return query;
  }
  const completed = new URLSearchParams(query);
  completed.set("scope", [...requested, ...offerable].join(" "));
  return completed;
}

/** A refusal page. */
function refuse(status: number, title: string, message: string): Decision {
  return { refusal: messagePage(status, title, message) };
}
