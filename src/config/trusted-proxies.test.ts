import { describe, expect, it } from "vitest";
import { z } from "zod";
import { NO_ENTRIES_MESSAGE } from "./env-fields.js";
import {
  parseIpAddress,
  parseTrustedProxies,
  parseTrustedProxyRange,
  WIDEST_IPV4_PROXY_PREFIX,
  WIDEST_IPV6_PROXY_PREFIX,
} from "./trusted-proxies.js";

/** The setting's schema, as the environment schema declares it. */
const SETTING = z
  .string()
  .optional()
  .transform((value, context) => parseTrustedProxies(value, context));

describe("parseTrustedProxies", () => {
  it("trusts nothing when unset", () => {
    expect(SETTING.parse(undefined)).toEqual([]);
  });

  it("reads addresses and CIDR ranges of both families", () => {
    const ranges = SETTING.parse(" 192.0.2.10, 198.51.100.0/24 ,2001:db8::/32, 2001:db8::1 ");

    expect(ranges).toEqual([
      { network: "192.0.2.10", prefix: 32, family: "ipv4" },
      { network: "198.51.100.0", prefix: 24, family: "ipv4" },
      { network: "2001:db8::", prefix: 32, family: "ipv6" },
      { network: "2001:db8::1", prefix: 128, family: "ipv6" },
    ]);
  });

  it("refuses a value of separators only", () => {
    const result = SETTING.safeParse(" , ");

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([NO_ENTRIES_MESSAGE]);
  });

  it("refuses a bad entry without repeating it", () => {
    const result = SETTING.safeParse("192.0.2.10, proxy.example.com");

    const messages = result.error?.issues.map((issue) => issue.message) ?? [];
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("each entry must be an IPv4 or IPv6 address");
    expect(messages[0]).not.toContain("proxy.example.com");
  });
});

describe("parseTrustedProxyRange", () => {
  it.each([
    ["a host name", "proxy.example.com"],
    ["a prefix of 0, which would trust every client", "0.0.0.0/0"],
    ["an IPv6 prefix of 0", "::/0"],
    ["an IPv4 prefix past 32", "192.0.2.0/33"],
    ["an IPv6 prefix past 128", "2001:db8::/129"],
    ["a prefix that is not a number", "192.0.2.0/x"],
    ["a signed prefix", "192.0.2.0/+8"],
    ["an empty prefix", "192.0.2.0/"],
    ["two prefixes", "192.0.2.0/24/8"],
    ["a zone index", "fe80::1%eth0"],
    ["IPv4 written inside IPv6", "::ffff:192.0.2.10"],
    ["an empty address", "/24"],
    ["an IPv4 range wider than /8", "10.0.0.0/7"],
    ["the first of two IPv4 /1 ranges that together trust every client", "0.0.0.0/1"],
    ["the second of them", "128.0.0.0/1"],
    ["an IPv6 range wider than /16", "2001::/15"],
    ["the first of two IPv6 /1 ranges that together trust every client", "::/1"],
    ["the second of them", "8000::/1"],
    ["an IPv6 range that holds every IPv4-mapped address", "::/16"],
    ["the widest IPv6 range holding the mapped block alone", "::/80"],
    ["a range just below the mapped block", "0:0:0:0:0:fffe::/79"],
    ["the mapped block itself", "::ffff:0:0/96"],
  ])("refuses %s", (_label, entry) => {
    expect(parseTrustedProxyRange(entry)).toBeUndefined();
  });

  it.each([
    [`10.0.0.0/${WIDEST_IPV4_PROXY_PREFIX}`, WIDEST_IPV4_PROXY_PREFIX],
    [`2001::/${WIDEST_IPV6_PROXY_PREFIX}`, WIDEST_IPV6_PROXY_PREFIX],
    ["::/81", 81],
    ["64:ff9b::/96", 96],
  ])("accepts %s, as wide as allowed or beside the mapped block", (entry, prefix) => {
    expect(parseTrustedProxyRange(entry)?.prefix).toBe(prefix);
  });

  it("keeps the address as written, host bits and all", () => {
    expect(parseTrustedProxyRange("192.0.2.10/24")).toEqual({
      network: "192.0.2.10",
      prefix: 24,
      family: "ipv4",
    });
  });
});

describe("parseIpAddress", () => {
  it.each([
    ["192.0.2.1", { family: "ipv4", address: "192.0.2.1" }],
    ["::ffff:192.0.2.1", { family: "ipv4", address: "192.0.2.1" }],
    ["::FFFF:c000:0201", { family: "ipv4", address: "192.0.2.1" }],
    ["0:0:0:0:0:ffff:192.0.2.1", { family: "ipv4", address: "192.0.2.1" }],
  ])("reads %s as IPv4", (text, expected) => {
    expect(parseIpAddress(text)).toEqual(expected);
  });

  it("expands an IPv6 address into its eight groups", () => {
    expect(parseIpAddress("2001:db8::7:1")).toEqual({
      family: "ipv6",
      address: "2001:db8::7:1",
      groups: [0x2001, 0xdb8, 0, 0, 0, 0, 7, 1],
    });
  });

  it("expands an IPv6 address with nothing before or after its compression", () => {
    expect(parseIpAddress("::1")).toMatchObject({ groups: [0, 0, 0, 0, 0, 0, 0, 1] });
    expect(parseIpAddress("2001:db8::")).toMatchObject({
      groups: [0x2001, 0xdb8, 0, 0, 0, 0, 0, 0],
    });
  });

  it("drops a zone index", () => {
    expect(parseIpAddress("fe80::1%eth0")).toMatchObject({ family: "ipv6", address: "fe80::1" });
  });

  it("reads IPv6 that only looks like a mapped address as IPv6", () => {
    expect(parseIpAddress("::fffe:192.0.2.1")).toMatchObject({ family: "ipv6" });
    expect(parseIpAddress("1::ffff:192.0.2.1")).toMatchObject({ family: "ipv6" });
  });

  it.each([["proxy.example.com"], [""], ["192.0.2.1:443"], ["[2001:db8::1]"]])(
    "refuses %j",
    (text) => {
      expect(parseIpAddress(text)).toBeUndefined();
    },
  );
});
