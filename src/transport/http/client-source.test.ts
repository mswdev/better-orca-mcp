import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import type { TrustedProxyRange } from "../../config/trusted-proxies.js";
import { FakeResponse, fakeRequest } from "../../test-support/oauth/fake-http.js";
import type { HttpRoute } from "../routes.js";
import {
  ClientSourceResolver,
  NO_REQUEST_SOURCE,
  parseForwardedHop,
  RequestSourceContext,
  sourceKey,
  UNKNOWN_SOURCE,
} from "./client-source.js";

const PROXY: TrustedProxyRange = { network: "192.0.2.10", prefix: 32, family: "ipv4" };
const INNER_PROXIES: TrustedProxyRange = { network: "198.51.100.0", prefix: 24, family: "ipv4" };
const IPV6_PROXY: TrustedProxyRange = { network: "2001:db8:ffff::", prefix: 48, family: "ipv6" };
const CLIENT = "203.0.113.7";

/** A request from a peer, with an `X-Forwarded-For` header when given. */
function requestFrom(peer: string | undefined, forwardedFor?: string | string[]): IncomingMessage {
  const headers = forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor };
  return { socket: { remoteAddress: peer }, headers } as unknown as IncomingMessage;
}

describe("ClientSourceResolver", () => {
  describe("with no trusted proxy", () => {
    const resolver = new ClientSourceResolver();

    it("counts a request by its peer address", () => {
      expect(resolver.sourceOf(requestFrom(CLIENT))).toBe(CLIENT);
    });

    it("ignores X-Forwarded-For, which any client can write", () => {
      expect(resolver.sourceOf(requestFrom(CLIENT, "192.0.2.99"))).toBe(CLIENT);
    });

    it("counts IPv4 reported inside IPv6 by a dual-stack listener as IPv4", () => {
      expect(resolver.sourceOf(requestFrom(`::ffff:${CLIENT}`))).toBe(CLIENT);
    });

    it("counts an IPv6 client by its /64", () => {
      const first = resolver.sourceOf(requestFrom("2001:db8:0:7::1"));
      const second = resolver.sourceOf(requestFrom("2001:db8:0:7:ffff:1:2:3"));
      const elsewhere = resolver.sourceOf(requestFrom("2001:db8:0:8::1"));

      expect(first).toBe("2001:db8:0:7::/64");
      expect(second).toBe(first);
      expect(elsewhere).toBe("2001:db8:0:8::/64");
    });

    it("counts a request whose socket has closed under one key", () => {
      expect(resolver.sourceOf(requestFrom(undefined))).toBe(UNKNOWN_SOURCE);
    });
  });

  describe("with trusted proxies", () => {
    const resolver = new ClientSourceResolver([PROXY, INNER_PROXIES, IPV6_PROXY]);

    it("counts a request by the address the trusted proxy forwards", () => {
      expect(resolver.sourceOf(requestFrom(PROXY.network, CLIENT))).toBe(CLIENT);
    });

    it("trusts a proxy reached over a dual-stack listener", () => {
      expect(resolver.sourceOf(requestFrom(`::ffff:${PROXY.network}`, CLIENT))).toBe(CLIENT);
    });

    it("takes the right-most address that is not a trusted proxy, ignoring what is left of it", () => {
      const chain = `192.0.2.99, ${CLIENT}, 198.51.100.4, 198.51.100.5`;

      expect(resolver.sourceOf(requestFrom(PROXY.network, chain))).toBe(CLIENT);
    });

    it("reads repeated headers as one list", () => {
      const headers = ["192.0.2.99", `${CLIENT}, 198.51.100.4`];

      expect(resolver.sourceOf(requestFrom(PROXY.network, headers))).toBe(CLIENT);
    });

    it("counts the left-most address when every one is a trusted proxy", () => {
      expect(resolver.sourceOf(requestFrom(PROXY.network, "198.51.100.4, 198.51.100.5"))).toBe(
        "198.51.100.4",
      );
    });

    it("stops at the last trusted proxy when an entry is not an address", () => {
      const chain = `${CLIENT}, unknown, 198.51.100.4`;

      expect(resolver.sourceOf(requestFrom(PROXY.network, chain))).toBe("198.51.100.4");
    });

    it("counts the proxy itself when it forwards nothing", () => {
      expect(resolver.sourceOf(requestFrom(PROXY.network))).toBe(PROXY.network);
      expect(resolver.sourceOf(requestFrom(PROXY.network, " "))).toBe(PROXY.network);
    });

    it("reads forwarded addresses with a port, and IPv6 behind an IPv6 proxy by its /64", () => {
      const chain = "[2001:db8:0:7::1]:4711";

      expect(resolver.sourceOf(requestFrom("2001:db8:ffff::1", chain))).toBe("2001:db8:0:7::/64");
      expect(resolver.sourceOf(requestFrom(PROXY.network, `${CLIENT}:4711`))).toBe(CLIENT);
    });

    it("ignores X-Forwarded-For from a peer it does not trust", () => {
      expect(resolver.sourceOf(requestFrom("192.0.2.11", CLIENT))).toBe("192.0.2.11");
    });
  });
});

describe("parseForwardedHop", () => {
  it.each([
    ["192.0.2.1", { family: "ipv4", address: "192.0.2.1" }],
    ["2001:db8::1", { family: "ipv6", address: "2001:db8::1" }],
    ["192.0.2.1:4711", { family: "ipv4", address: "192.0.2.1" }],
    ["[2001:db8::1]:4711", { family: "ipv6", address: "2001:db8::1" }],
    ["[::ffff:192.0.2.1]:80", { family: "ipv4", address: "192.0.2.1" }],
    ["fe80::1%eth0", { family: "ipv6", address: "fe80::1" }],
  ])("reads %j, a form a proxy writes", (hop, expected) => {
    expect(parseForwardedHop(hop)).toMatchObject(expected);
  });

  it.each([
    ["unknown"],
    [""],
    ["proxy.example.com:80"],
    ["[2001:db8::1"],
    ["192.0.2.1:port"],
    ["192.0.2.1:99999"],
    ["192.0.2.1:"],
    ["[2001:db8::1]"],
    ["[2001:db8::1]:"],
    ["192.0.2.1%eth0"],
  ])("refuses %j", (hop) => {
    expect(parseForwardedHop(hop)).toBeUndefined();
  });

  it.each([
    ["0x7f.1"],
    ["127.1"],
    ["2130706433"],
    ["01.2.3.4"],
    ["user@1.2.3.4"],
    ["0xc0.0.2.1"],
    ["0xc0.0.2.1:80"],
    ["[127.1]:80"],
  ])(
    "refuses %j, an obsolete spelling of an IPv4 address that the URL parser would read",
    (hop) => {
      expect(parseForwardedHop(hop)).toBeUndefined();
    },
  );
});

describe("ClientSourceResolver with an obsolete spelling of a trusted proxy", () => {
  it("stops at the last trusted address instead of reading the hop as the trusted proxy", () => {
    const resolver = new ClientSourceResolver([PROXY, INNER_PROXIES]);
    // 0xc6.51.100.4 is 198.51.100.4, a trusted inner proxy, to the URL parser only.
    const chain = `${CLIENT}, 0xc6.51.100.4`;

    expect(resolver.sourceOf(requestFrom(PROXY.network, chain))).toBe(PROXY.network);
  });
});

describe("RequestSourceContext", () => {
  const resolver = new ClientSourceResolver([PROXY]);

  /** A route whose handler records the source it runs under, after an await. */
  function recordingRoute(context: RequestSourceContext, seen: string[]): HttpRoute {
    return {
      method: "GET",
      path: "/oauth/token",
      handler: async () => {
        await Promise.resolve();
        seen.push(context.sourceOfCurrentRequest());
      },
    };
  }

  it("gives a wrapped handler, and all it awaits, its request's source", async () => {
    const context = new RequestSourceContext(resolver);
    const seen: string[] = [];
    const [route] = context.wrapRoutes([recordingRoute(context, seen)]);
    const request = fakeRequest("/oauth/token", { "x-forwarded-for": CLIENT });
    request.socket = { remoteAddress: PROXY.network } as typeof request.socket;

    await route?.handler(request, new FakeResponse().asServerResponse());

    expect(seen).toEqual([CLIENT]);
    expect(route?.path).toBe("/oauth/token");
  });

  it("gives work outside any request one shared key, never none", () => {
    const context = new RequestSourceContext(resolver);

    expect(context.sourceOfCurrentRequest()).toBe(NO_REQUEST_SOURCE);
  });
});

describe("sourceKey", () => {
  it("writes the /64 in short hexadecimal groups", () => {
    const key = sourceKey({
      family: "ipv6",
      address: "",
      groups: [0x2001, 0xdb8, 0, 0xa, 1, 2, 3, 4],
    });

    expect(key).toBe("2001:db8:0:a::/64");
  });
});
