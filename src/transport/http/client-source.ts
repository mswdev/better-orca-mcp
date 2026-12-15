import type { IncomingMessage } from "node:http";
import { BlockList, SocketAddress } from "node:net";
import {
  type ParsedAddress,
  parseIpAddress,
  type TrustedProxyRange,
} from "../../config/trusted-proxies.js";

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

/** The header each proxy appends the address it received the request from to. */
const FORWARDED_FOR_HEADER = "x-forwarded-for";
const LIST_SEPARATOR = ",";
const IPV6_NETWORK_GROUPS = 4;
const HEX = 16;
const IPV6_NETWORK_SUFFIX = "::/64";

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
 * One `X-Forwarded-For` entry: an address, or an address with a port as some proxies write it
 * (`192.0.2.1:4711`, `[2001:db8::1]:4711`).
 *
 * @param hop - The trimmed entry.
 * @returns The address, or `undefined` when the entry is empty or not an address.
 */
export function parseForwardedHop(hop: string): ParsedAddress | undefined {
  const plain = parseIpAddress(hop);
  if (plain !== undefined || hop.length === 0) {
    return plain;
  }
  const withPort = SocketAddress.parse(hop);
  return withPort === undefined ? undefined : parseIpAddress(withPort.address);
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
