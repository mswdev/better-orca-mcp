import { isIPv4, isIPv6 } from "node:net";
import type { z } from "zod";
import { NO_ENTRIES_MESSAGE, parseCommaList } from "./env-fields.js";

/**
 * `MCP_HTTP_TRUSTED_PROXIES`, the reverse proxies whose `X-Forwarded-For` the server believes
 * when it decides which address a sign-in came from, and the address parsing both it and the
 * sign-in limits use. Each entry is an address or a CIDR range.
 */

/** One trusted address range. */
export interface TrustedProxyRange {
  /** The network address, as written. */
  readonly network: string;
  /** The prefix length in bits: 32 or 128 for a single address. */
  readonly prefix: number;
  /** The address family. */
  readonly family: "ipv4" | "ipv6";
}

/**
 * An address as the server compares it. IPv4 written inside IPv6 (`::ffff:192.0.2.1`, which a
 * dual-stack listener reports for every IPv4 client) is IPv4 here.
 */
export type ParsedAddress =
  | { readonly family: "ipv4"; readonly address: string }
  | { readonly family: "ipv6"; readonly address: string; readonly groups: readonly number[] };

const IPV4_BITS = 32;
const IPV6_BITS = 128;
const IPV6_GROUPS = 8;
const HEX = 16;
const BITS_PER_BYTE = 8;
const BYTE_MASK = 0xff;
/** The groups of `::ffff:a.b.c.d`: five zero groups, then `ffff`, then the IPv4 address. */
const MAPPED_ZERO_GROUPS = 5;
const MAPPED_MARKER = 0xffff;
const PREFIX_SEPARATOR = "/";
const ZONE_SEPARATOR = "%";
const GROUP_SEPARATOR = ":";
const COMPRESSION = "::";
const DECIMAL_DIGITS = /^\d{1,3}$/;

/** Why an entry is refused; the message never repeats the entry. */
const ENTRY_MESSAGE =
  "each entry must be an IPv4 or IPv6 address, or a CIDR range such as 192.0.2.0/24 or 2001:db8::/32, with a prefix above 0; write IPv4 addresses in dotted form, with no zone index";

/**
 * Parses `MCP_HTTP_TRUSTED_PROXIES`.
 *
 * @param value - The raw comma-separated list, or `undefined` when unset.
 * @param context - zod refinement context, to report a bad entry.
 * @returns The ranges; empty when unset, so that no forwarded address is believed.
 * @example
 * parseTrustedProxies("192.0.2.10, 198.51.100.0/24", context);
 * // [{ network: "192.0.2.10", prefix: 32, family: "ipv4" },
 * //  { network: "198.51.100.0", prefix: 24, family: "ipv4" }]
 */
export function parseTrustedProxies(
  value: string | undefined,
  context: z.core.$RefinementCtx,
): TrustedProxyRange[] {
  const entries = parseCommaList(value);
  if (value !== undefined && entries === undefined) {
    context.addIssue({ code: "custom", message: NO_ENTRIES_MESSAGE });
  }
  const ranges = (entries ?? []).map(parseTrustedProxyRange);
  if (ranges.some((range) => range === undefined)) {
    context.addIssue({ code: "custom", message: ENTRY_MESSAGE });
  }
  return ranges.filter((range) => range !== undefined);
}

/**
 * Parses one entry. Refused: a prefix of 0, which would trust every address so that any client
 * could choose its own source; a zone index; and IPv4 written inside IPv6, which the server
 * compares as IPv4.
 *
 * @param entry - `address` or `address/prefix`.
 * @returns The range, or `undefined` when the entry is not one.
 */
export function parseTrustedProxyRange(entry: string): TrustedProxyRange | undefined {
  const [network = "", prefixText, extra] = entry.split(PREFIX_SEPARATOR);
  const parsed = network.includes(ZONE_SEPARATOR) ? undefined : parseIpAddress(network);
  if (parsed === undefined || extra !== undefined || isIPv4(network) !== isIPv4(parsed.address)) {
    return undefined;
  }
  const bits = parsed.family === "ipv4" ? IPV4_BITS : IPV6_BITS;
  const prefix = prefixText === undefined ? bits : parsePrefix(prefixText, bits);
  return prefix === undefined ? undefined : { network, prefix, family: parsed.family };
}

/**
 * Parses an IP address as a socket or a forwarding header gives it: a zone index (`%eth0`) is
 * dropped, and IPv4 written inside IPv6 becomes IPv4.
 *
 * @param text - The address, without brackets or port.
 * @returns The address, or `undefined` when the text is not one.
 * @example
 * parseIpAddress("::ffff:192.0.2.1"); // { family: "ipv4", address: "192.0.2.1" }
 */
export function parseIpAddress(text: string): ParsedAddress | undefined {
  const [address = ""] = text.split(ZONE_SEPARATOR);
  if (isIPv4(address)) {
    return { family: "ipv4", address };
  }
  if (!isIPv6(address)) {
    return undefined;
  }
  const groups = ipv6Groups(address);
  const mapped = mappedIPv4(groups);
  return mapped === undefined
    ? { family: "ipv6", address, groups }
    : { family: "ipv4", address: mapped };
}

/** The eight 16-bit groups of a valid IPv6 address, with `::` and a dotted tail expanded. */
function ipv6Groups(address: string): number[] {
  const [head = "", tail] = address.split(COMPRESSION);
  const headGroups = groupsOf(head);
  const tailGroups = tail === undefined ? [] : groupsOf(tail);
  const missing = IPV6_GROUPS - headGroups.length - tailGroups.length;
  return [...headGroups, ...new Array<number>(missing).fill(0), ...tailGroups];
}

/** The groups of one side of `::`; a dotted IPv4 part is two groups. */
function groupsOf(part: string): number[] {
  const pieces = part.split(GROUP_SEPARATOR).filter((piece) => piece.length > 0);
  return pieces.flatMap((piece) =>
    isIPv4(piece) ? dottedGroups(piece) : [Number.parseInt(piece, HEX)],
  );
}

/** A dotted IPv4 address as two 16-bit groups. */
function dottedGroups(dotted: string): number[] {
  const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);
  return [(a << BITS_PER_BYTE) | b, (c << BITS_PER_BYTE) | d];
}

/** The dotted IPv4 address inside `::ffff:a.b.c.d`, or `undefined` for any other IPv6. */
function mappedIPv4(groups: readonly number[]): string | undefined {
  const isMapped =
    groups.slice(0, MAPPED_ZERO_GROUPS).every((group) => group === 0) &&
    groups[MAPPED_ZERO_GROUPS] === MAPPED_MARKER;
  if (!isMapped) {
    return undefined;
  }
  const [high = 0, low = 0] = groups.slice(MAPPED_ZERO_GROUPS + 1);
  const bytes = [high >> BITS_PER_BYTE, high & BYTE_MASK, low >> BITS_PER_BYTE, low & BYTE_MASK];
  return bytes.join(".");
}

/** A prefix length from 1 to the family's bits, in plain decimal. */
function parsePrefix(text: string, bits: number): number | undefined {
  if (!DECIMAL_DIGITS.test(text)) {
    return undefined;
  }
  const prefix = Number(text);
  return prefix >= 1 && prefix <= bits ? prefix : undefined;
}
