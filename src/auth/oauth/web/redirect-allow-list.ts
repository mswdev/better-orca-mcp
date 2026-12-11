import { isLoopbackHost } from "../../../config/oauth-settings.js";

/**
 * The operator's list of redirect URIs an authorization may return to, checked before the OAuth
 * library sees a request and again when a client registers. A redirect URI is where the
 * authorization code goes, so a client that names any other is refused.
 */

/**
 * The redirect URIs allowed without configuration: the hosted Claude and ChatGPT callbacks, and
 * the loopback callback that local clients such as Claude Code listen on, at any port.
 */
export const DEFAULT_REDIRECT_URIS: readonly string[] = [
  // The one callback of claude.ai, Claude Desktop, mobile and Cowork, and Claude Code's loopback
  // callbacks at any port ("Callback URLs" in
  // https://claude.com/docs/connectors/building/authentication).
  "https://claude.ai/api/mcp/auth_callback",
  // ChatGPT's stable callback, used with an authorization server that returns `iss` and says so
  // in its metadata, as this one does. Otherwise ChatGPT uses a callback with an id in it
  // (https://developers.openai.com/apps-sdk/build/auth).
  "https://chatgpt.com/connector_platform_oauth_redirect",
  "http://localhost/callback",
  "http://127.0.0.1/callback",
];

/**
 * Matches redirect URIs exactly, with one exception from RFC 8252 section 7.3: an `http` loopback
 * redirect matches an entry that differs only by port, because a local client listens on a port
 * it picks at run time. The loopback URI must already be in the form `URL` writes it, so a
 * different spelling of the same address (upper case, dot segments, an empty query) is refused.
 */
export class RedirectAllowList {
  private readonly entries: ReadonlySet<string>;

  /**
   * @param extra - `MCP_OAUTH_REDIRECT_URIS`, added to {@link DEFAULT_REDIRECT_URIS}.
   */
  constructor(extra: readonly string[] = []) {
    this.entries = new Set([...DEFAULT_REDIRECT_URIS, ...extra]);
  }

  /**
   * Tells whether an authorization may return to a redirect URI.
   *
   * @param uri - The redirect URI as the client sent it.
   * @returns True for an entry, or a loopback URI that is an entry but for its port.
   */
  allows(uri: string): boolean {
    if (this.entries.has(uri)) {
      return true;
    }
    const withoutPort = loopbackWithoutPort(uri);
    return withoutPort !== undefined && this.entries.has(withoutPort);
  }

  /**
   * Tells whether every one of a client's redirect URIs is allowed.
   *
   * @param uris - The client's redirect URIs.
   * @returns True when there is at least one and each is allowed.
   */
  allowsEvery(uris: readonly string[]): boolean {
    return uris.length > 0 && uris.every((uri) => this.allows(uri));
  }
}

/**
 * A plain `http` loopback URI without its port, or `undefined` for any other URI, or one not in
 * the form `URL` writes it, or one with a user name or password.
 */
function loopbackWithoutPort(uri: string): string | undefined {
  const url = URL.parse(uri);
  const isPlainLoopback =
    url !== null &&
    url.protocol === "http:" &&
    url.href === uri &&
    url.username === "" &&
    url.password === "" &&
    isLoopbackHost(url.hostname);
  if (!isPlainLoopback) {
    return undefined;
  }
  url.port = "";
  return url.href;
}
