import {
  localhostAllowedHostnames,
  validateHostHeader,
  validateOriginHeader,
} from "@modelcontextprotocol/server";

/** Where the HTTP transport's host allow-list comes from. */
export interface AllowedHostSettings {
  /** `MCP_HTTP_ALLOWED_HOSTS`, when set. */
  readonly allowedHosts?: readonly string[];
  /** `MCP_PUBLIC_URL`, when set. */
  readonly publicUrl?: string;
}

/** A DNS name or IPv4 address, already lowercased: letters, digits, `.`, `_` and `-`. */
const HOST_NAME_PATTERN = /^[a-z0-9_.-]+$/;
/** An IPv6 address in brackets, as it appears in a `Host` header: `[::1]`. */
const BRACKETED_IPV6_PATTERN = /^\[[0-9a-f:.]+\]$/;

/**
 * Decides which `Host` names the HTTP transport answers (DNS-rebinding protection). Matching is
 * by host name, whatever the port.
 *
 * - `MCP_HTTP_ALLOWED_HOSTS` set: exactly those names.
 * - Unset: the loopback names (`localhost`, `127.0.0.1`, `[::1]`), plus the host of
 *   `MCP_PUBLIC_URL` when it is set. This holds whatever address the server binds: on `0.0.0.0`
 *   a request addressed to any other name is refused with `403`. Allowing every name instead
 *   would let a web page that rebinds its own domain to this server's address drive it from a
 *   browser on the same network, which is the whole attack when authentication is off.
 *
 * @param settings - The configured list and public URL.
 * @returns Lowercased host names.
 * @throws Error naming `MCP_HTTP_ALLOWED_HOSTS` when an entry carries a scheme, port, path or
 *   anything else that is not a host name.
 */
export function resolveAllowedHosts(settings: AllowedHostSettings): readonly string[] {
  if (settings.allowedHosts !== undefined) {
    return settings.allowedHosts.map(parseAllowedHost);
  }
  const loopbackNames = localhostAllowedHostnames();
  if (settings.publicUrl === undefined) {
    return loopbackNames;
  }
  return [...loopbackNames, new URL(settings.publicUrl).hostname];
}

/** Lowercases one configured entry and checks that it is a bare host name. */
function parseAllowedHost(entry: string): string {
  const host = entry.toLowerCase();
  if (HOST_NAME_PATTERN.test(host) || BRACKETED_IPV6_PATTERN.test(host)) {
    return host;
  }
  throw new Error(
    "MCP_HTTP_ALLOWED_HOSTS: each entry must be a host name or a bracketed IPv6 address, without scheme, port or path",
  );
}

/**
 * Checks a request's `Host` header (`validateHostHeader` from `@modelcontextprotocol/server`).
 *
 * @param host - The header value; a missing header is refused.
 * @param allowedHosts - From {@link resolveAllowedHosts}.
 * @returns True when the host name is allowed.
 */
export function isAllowedHost(host: string | undefined, allowedHosts: readonly string[]): boolean {
  return validateHostHeader(host, [...allowedHosts]).ok;
}

/**
 * Checks a request's `Origin` header against the same names (`validateOriginHeader` from
 * `@modelcontextprotocol/server`). Clients that are not browsers send no `Origin`, and pass; a
 * browser page from any other site is refused, as the MCP Streamable HTTP transport requires.
 *
 * @param origin - The header value, if any.
 * @param allowedHosts - From {@link resolveAllowedHosts}.
 * @returns True when there is no `Origin` header or its host name is allowed.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  allowedHosts: readonly string[],
): boolean {
  return validateOriginHeader(origin, [...allowedHosts]).ok;
}
