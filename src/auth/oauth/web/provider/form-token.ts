import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

/**
 * Protects the login and consent form against submission from another site. Three checks, any
 * of which refuses:
 *
 * - the form carries a token bound to the sign-in it was rendered for: an HMAC of the sign-in's
 *   interaction id, whose cookie another site cannot read;
 * - `Sec-Fetch-Site`, when the browser sends it, says the request came from this origin;
 * - `Origin`, when it names one, is this origin. The page's `Referrer-Policy: no-referrer`
 *   makes browsers send `Origin: null` for the page's own form, so `null` is not a refusal.
 *
 * The interaction cookie is also `SameSite=Lax`, so another site's form does not carry it.
 */

/** The form field that carries the token. */
export const FORM_TOKEN_FIELD = "form_token";

/** Separates this use of the key from any other. */
const FORM_TOKEN_CONTEXT = "better-orca-mcp interaction form\n";

/** What `Origin` holds when the browser withholds the origin. */
const OPAQUE_ORIGIN = "null";

/** Issues and checks form tokens. */
export class InteractionFormGuard {
  /**
   * @param key - A server secret: the library's current cookie key.
   * @param origin - The public origin, such as `https://orca.example.com`.
   */
  constructor(
    private readonly key: string,
    private readonly origin: string,
  ) {}

  /**
   * The token for one sign-in's form.
   *
   * @param interactionId - The library's interaction id.
   * @returns A base64url HMAC-SHA256.
   */
  tokenFor(interactionId: string): string {
    return createHmac("sha256", this.key)
      .update(`${FORM_TOKEN_CONTEXT}${interactionId}`)
      .digest("base64url");
  }

  /**
   * Checks a submitted token in constant time.
   *
   * @param interactionId - The interaction the request's cookie names.
   * @param presented - The submitted token, if any.
   * @returns True when it is the token for that interaction.
   */
  isGenuine(interactionId: string, presented: string | null): boolean {
    if (presented === null) {
      return false;
    }
    const expected = Buffer.from(this.tokenFor(interactionId));
    const given = Buffer.from(presented);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /**
   * Checks the browser's statement of where a submission came from.
   *
   * @param headers - The request headers.
   * @returns False when `Sec-Fetch-Site` is not `same-origin`, or `Origin` names another origin.
   */
  isSameOrigin(headers: IncomingHttpHeaders): boolean {
    const { origin } = headers;
    const site = headers["sec-fetch-site"];
    const isOriginAccepted =
      origin === undefined || origin === OPAQUE_ORIGIN || origin === this.origin;
    return isOriginAccepted && (site === undefined || site === "same-origin");
  }
}
