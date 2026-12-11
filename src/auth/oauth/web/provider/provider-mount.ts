import type { IncomingMessage, ServerResponse } from "node:http";
import type Provider from "oidc-provider";
import type { HttpRouteHandler } from "../../../../transport/routes.js";
import { findBodyRefusal, writeOAuthRefusal } from "../request-body.js";

/**
 * Hands requests to the OAuth library. The library is a Koa application that builds every URL
 * it writes (endpoint metadata, redirects, the interaction's return address) from the request's
 * host and scheme (`lib/helpers/oidc_context.js`, `urlFor` from `ctx.href`), and it trusts
 * forwarding headers (`provider.proxy = true`) so that it knows when the public URL is https
 * behind a TLS proxy. So before it sees a request, the host and scheme are set from the public
 * URL, and every other forwarding header the client sent is removed.
 */

/** Forwarding headers a client could use to change what the library believes; all removed. */
const REMOVED_FORWARDING_HEADERS = [
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-port",
  "x-forwarded-prefix",
  "x-forwarded-server",
  "x-real-ip",
] as const;

/**
 * Sets a request's host and scheme to the public origin's, whatever the client sent.
 *
 * @param request - The request, before the library reads it.
 * @param origin - The public origin.
 */
export function pinPublicOrigin(request: IncomingMessage, origin: URL): void {
  request.headers.host = origin.host;
  request.headers["x-forwarded-host"] = origin.host;
  request.headers["x-forwarded-proto"] = origin.protocol.slice(0, -1);
  for (const name of REMOVED_FORWARDING_HEADERS) {
    delete request.headers[name];
  }
}

/** The library's request listener: resolves once it has answered. */
export type ProviderListener = (
  request: IncomingMessage,
  response: ServerResponse,
) => Promise<void>;

/**
 * Builds the route handler that passes requests to the library. A request whose body the library
 * would read (`POST`) must declare a length within the bound first.
 *
 * @param provider - The library, already configured.
 * @param origin - The public origin.
 * @returns The handler for every library route.
 */
export function createProviderHandler(provider: Provider, origin: URL): HttpRouteHandler {
  const listener = provider.callback() as ProviderListener;
  return async (request, response) => {
    const refusal = request.method === "POST" ? findBodyRefusal(request) : undefined;
    if (refusal !== undefined) {
      writeOAuthRefusal(response, refusal);
      return;
    }
    pinPublicOrigin(request, origin);
    await listener(request, response);
  };
}
