/**
 * Rules for the OAuth settings that need more than a field type: the hosts whose client metadata
 * documents may be fetched, and the public URL that becomes the issuer and the resource.
 */

/**
 * The hosted clients whose client metadata documents are fetched when
 * `MCP_OAUTH_CLIENT_METADATA_HOSTS` is unset: Claude and ChatGPT.
 *
 * - `claude.ai` holds Claude Code's document
 *   (`https://claude.ai/oauth/claude-code-client-metadata`, "Callback URLs" in
 *   https://claude.com/docs/connectors/building/authentication). The same page says hosted Claude
 *   uses a document Anthropic hosts, without giving its address.
 * - `chatgpt.com` holds ChatGPT's (`https://chatgpt.com/oauth/client.json`, or
 *   `https://chatgpt.com/oauth/<callback id>/client.json` for a server that does not return `iss`;
 *   https://developers.openai.com/apps-sdk/build/auth).
 */
export const DEFAULT_CLIENT_METADATA_HOSTS: readonly string[] = ["claude.ai", "chatgpt.com"];

/** The longest DNS name (RFC 1035 section 2.3.4, without the trailing dot). */
const MAX_DNS_NAME_LENGTH = 253;

/**
 * A DNS name of at least two labels whose last label starts with a letter, so an IP address can
 * never match. Each label is 1 to 63 letters, digits or inner hyphens. Linear-time: every label
 * ends at a dot, and a dot can start nothing but the next label.
 */
const DNS_NAME_PATTERN =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** RFC 6761 section 6.3: every name under `localhost` is this machine. */
const LOCALHOST_SUFFIX = ".localhost";

/** IPv4 loopback, `127.0.0.0/8`, as `URL` normalises it. */
const IPV4_LOOPBACK_PATTERN = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** Host names, as `URL.hostname` gives them, that always mean this machine. */
const LOOPBACK_HOST_NAMES: ReadonlySet<string> = new Set(["localhost", "[::1]"]);

/** What a public URL must look like for OAuth, named for the error message. */
const PUBLIC_URL_PROBLEMS = {
  scheme: "must use https: (http: only for a loopback host, such as http://127.0.0.1:3000)",
  origin:
    "must be the server's origin only, such as https://orca.example.com: no path, query, fragment or user name",
} as const;

/**
 * Checks one `MCP_OAUTH_CLIENT_METADATA_HOSTS` entry. There is no wildcard: client metadata
 * documents are fetched only from hosts the operator lists, and a fetch to any other host is
 * refused before a connection is made.
 *
 * @param entry - One trimmed, non-empty entry.
 * @returns The lowercased host name, or `undefined` when the entry is not a DNS name: a scheme,
 *   port, path, wildcard, IP address or `localhost` name is refused.
 * @example normalizeClientMetadataHost("Claude.AI") // "claude.ai"
 */
export function normalizeClientMetadataHost(entry: string): string | undefined {
  const host = entry.toLowerCase();
  return isPublicDnsName(host) ? host : undefined;
}

/** True for a DNS name of two or more labels that is not under `localhost`. */
function isPublicDnsName(host: string): boolean {
  return (
    host.length <= MAX_DNS_NAME_LENGTH &&
    DNS_NAME_PATTERN.test(host) &&
    !host.endsWith(LOCALHOST_SUFFIX)
  );
}

/**
 * Checks the public URL OAuth is built on: it becomes the issuer, and `<origin>/mcp` the
 * protected resource, so it must be an origin that clients reach over https. Plain http is
 * accepted only for a loopback host, where nothing crosses a network.
 *
 * @param publicUrl - `MCP_PUBLIC_URL`, already known to be an http or https URL.
 * @returns Why the URL cannot be used for OAuth, or `undefined` when it can.
 */
export function findOAuthPublicUrlProblem(publicUrl: string): string | undefined {
  const url = new URL(publicUrl);
  const hasMoreThanOrigin =
    url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "";
  if (hasMoreThanOrigin || url.password !== "") {
    return PUBLIC_URL_PROBLEMS.origin;
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return PUBLIC_URL_PROBLEMS.scheme;
  }
  return undefined;
}

/**
 * Tells whether a host name, as `URL.hostname` gives it, always means this machine.
 *
 * @param hostname - A URL's host name: lowercased, IPv6 in brackets.
 * @returns True for `localhost`, `127.0.0.0/8` and `[::1]`.
 */
export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOST_NAMES.has(hostname) || IPV4_LOOPBACK_PATTERN.test(hostname);
}
