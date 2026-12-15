import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import { BlockList, isIP } from "node:net";
import {
  type ParsedAddress,
  parseIpAddress,
  type TrustedProxyRange,
} from "../../config/trusted-proxies.js";
import type { HttpRoute, HttpRouteHandler } from "../routes.js";

/**
 * Which source a request came from, as the sign-in limits count it. The source is the
 * connection's peer address. Only when the peer is a proxy the operator trusts
 * (`MCP_HTTP_TRUSTED_PROXIES`) is `X-Forwarded-For` read, from the right: each proxy appends the
 * address it received the request from, so the right-most address that is not itself a trusted
 * proxy is the first one no trusted proxy can vouch for, and everything left of it may be forged.
 *
 * A source is keyed by its IPv4 address, or by the /64 network of its IPv6 address, because one
 * IPv6 host is normally given a whole /64. Anything the server cannot read (a closed socket, a
 * forwarded entry that is not an address) is keyed by the last address it could trust, never by
 * a fresh key a client could vary.
 *
 * Read the header before the OAuth mount deletes it (`pinPublicOrigin`).
 */

/** The key of a request whose peer address is unknown (its socket has already closed). */
export const UNKNOWN_SOURCE = "unknown";

/**
 * The source of work that no request is being handled for. It is one shared key, so such work is
 * counted under a source's ceiling like any other, never left uncounted.
 */
export const NO_REQUEST_SOURCE = UNKNOWN_SOURCE;

/** The header each proxy appends the address it received the request from to. */
const FORWARDED_FOR_HEADER = "x-forwarded-for";
const LIST_SEPARATOR = ",";
const IPV6_NETWORK_GROUPS = 4;
const HEX = 16;
const IPV6_NETWORK_SUFFIX = "::/64";
/** `a.b.c.d:port`, an IPv4 address with a port: digits and dots, one colon, a decimal port. */
const IPV4_WITH_PORT = /^([\d.]+):(\d{1,5})$/;
/** `[v6]:port`, an IPv6 address in brackets with a port. */
const IPV6_WITH_PORT = /^\[([^\]]+)\]:(\d{1,5})$/;
const MAX_PORT = 65_535;

/** Decides the source of a request; one per server, built from `MCP_HTTP_TRUSTED_PROXIES`. */
export class ClientSourceResolver {
  private readonly trusted = new BlockList();

  /**
   * @param trustedProxies - The proxies whose forwarded address is believed; none by default.
   */
  constructor(trustedProxies: readonly TrustedProxyRange[] = []) {
    for (const range of trustedProxies) {
      this.trusted.addSubnet(range.network, range.prefix, range.family);
    }
  }

  /**
   * The key of the source a request came from.
   *
   * @param request - The request, before anything has removed its forwarding headers.
   * @returns An IPv4 address, an IPv6 /64 (`2001:db8:0:1::/64`), or {@link UNKNOWN_SOURCE}.
   * @example
   * // Peer 192.0.2.10 is trusted; the header says "203.0.113.7, 192.0.2.11" and 192.0.2.11 is
   * // trusted too: the source is 203.0.113.7.
   */
  sourceOf(request: IncomingMessage): string {
    const peer = parseIpAddress(request.socket.remoteAddress ?? "");
    if (peer === undefined) {
      return UNKNOWN_SOURCE;
    }
    return sourceKey(this.walkForwardedFor(peer, forwardedFor(request)));
  }

  /**
   * Walks the forwarded addresses from the right while each hop so far is trusted, and returns
   * the first untrusted one. A hop that is not an address stops the walk at the last trusted one.
   */
  private walkForwardedFor(peer: ParsedAddress, header: string): ParsedAddress {
    const hopsFromRight = header
      .split(LIST_SEPARATOR)
      .map((hop) => hop.trim())
      .reverse();
    let current = peer;
    for (const hop of hopsFromRight) {
      const next = this.isTrusted(current) ? parseForwardedHop(hop) : undefined;
      if (next === undefined) {
        return current;
      }
      current = next;
    }
    return current;
  }

  /** Whether an address is one of the trusted proxies. */
  private isTrusted(address: ParsedAddress): boolean {
    return this.trusted.check(address.address, address.family);
  }
}

/** The `X-Forwarded-For` list; Node joins repeated headers of this name with commas already. */
function forwardedFor(request: IncomingMessage): string {
  const header = request.headers[FORWARDED_FOR_HEADER];
  return Array.isArray(header) ? header.join(LIST_SEPARATOR) : (header ?? "");
}

/**
 * The source of the request being handled, for code that runs on its behalf but is not handed the
 * request: the OAuth library's client metadata document fetches, which may start at any route
 * that looks a client up.
 */
export class RequestSourceContext {
  private readonly current = new AsyncLocalStorage<string>();

  /**
   * @param resolver - Decides each request's source.
   */
  constructor(private readonly resolver: ClientSourceResolver) {}

  /**
   * Wraps routes so that everything their handlers run knows the request's source. The source is
   * read before the handler runs, so before anything removes the forwarding headers.
   *
   * @param routes - The routes.
   * @returns The same routes with wrapped handlers.
   */
  wrapRoutes(routes: readonly HttpRoute[]): HttpRoute[] {
    return routes.map((route) => ({ ...route, handler: this.wrap(route.handler) }));
  }

  /**
   * The source of the request being handled.
   *
   * @returns Its key, or {@link NO_REQUEST_SOURCE} outside any wrapped handler.
   */
  sourceOfCurrentRequest(): string {
    return this.current.getStore() ?? NO_REQUEST_SOURCE;
  }

  /** One handler, run with its request's source. */
  private wrap(handler: HttpRouteHandler): HttpRouteHandler {
    return (request, response) =>
      this.current.run(this.resolver.sourceOf(request), () => handler(request, response));
  }
}

/**
 * One `X-Forwarded-For` entry, in a form a proxy writes: a plain IPv4 or IPv6 address,
 * `a.b.c.d:port` or `[v6]:port`, with the address part one that Node's own `isIP` accepts. Any
 * other spelling is refused, so that `127.1`, `0x7f.0.0.1`, `2130706433`, `01.2.3.4` or
 * `user@192.0.2.1` cannot stand for a trusted proxy's address.
 *
 * @param hop - The trimmed entry.
 * @returns The address, or `undefined` when the entry is empty or not in one of those forms.
 * @example
 * parseForwardedHop("[2001:db8::1]:4711"); // the IPv6 address 2001:db8::1
 * parseForwardedHop("127.1"); // undefined
 */
export function parseForwardedHop(hop: string): ParsedAddress | undefined {
  const address = addressPartOf(hop);
  return address !== undefined && isIP(address) !== 0 ? parseIpAddress(address) : undefined;
}

/** The address part of an entry with a port, or the whole entry; `undefined` for a bad port. */
function addressPartOf(hop: string): string | undefined {
  const withPort = IPV4_WITH_PORT.exec(hop) ?? IPV6_WITH_PORT.exec(hop);
  if (withPort === null) {
    return hop;
  }
  const [, address, port] = withPort;
  return Number(port) <= MAX_PORT ? address : undefined;
}

/**
 * The key a source is counted under: the IPv4 address, or the /64 an IPv6 address is in.
 *
 * @param address - The source's address.
 * @returns The key.
 */
export function sourceKey(address: ParsedAddress): string {
  if (address.family === "ipv4") {
    return address.address;
  }
  const network = address.groups.slice(0, IPV6_NETWORK_GROUPS).map((group) => group.toString(HEX));
  return `${network.join(":")}${IPV6_NETWORK_SUFFIX}`;
}
