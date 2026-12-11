import { describe, expect, it } from "vitest";
import { isAllowedHost, isAllowedOrigin, resolveAllowedHosts } from "./host-allow-list.js";

const LOOPBACK_NAMES = ["localhost", "127.0.0.1", "[::1]"];

describe("resolveAllowedHosts", () => {
  it("allows only the loopback names when nothing is configured", () => {
    expect(resolveAllowedHosts({})).toEqual(LOOPBACK_NAMES);
  });

  it("adds the public URL's host name to the loopback names", () => {
    const hosts = resolveAllowedHosts({ publicUrl: "https://orca.example.com:8443/mcp" });

    expect(hosts).toEqual([...LOOPBACK_NAMES, "orca.example.com"]);
  });

  it("uses a configured list exactly, lowercased, ignoring the public URL", () => {
    const hosts = resolveAllowedHosts({
      allowedHosts: ["Orca.Example.com", "192.0.2.10", "[2001:DB8::1]", "mcp_internal"],
      publicUrl: "https://other.example.com",
    });

    expect(hosts).toEqual(["orca.example.com", "192.0.2.10", "[2001:db8::1]", "mcp_internal"]);
  });

  it.each([
    "orca.example.com:3000",
    "https://orca.example.com",
    "orca.example.com/mcp",
    "*.example.com",
    "2001:db8::1",
  ])("refuses the entry %s, naming the variable", (entry) => {
    expect(() => resolveAllowedHosts({ allowedHosts: [entry] })).toThrow(/MCP_HTTP_ALLOWED_HOSTS/);
  });
});

describe("isAllowedHost", () => {
  it.each(["localhost", "localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST"])(
    "allows %s whatever the port",
    (host) => {
      expect(isAllowedHost(host, LOOPBACK_NAMES)).toBe(true);
    },
  );

  it.each([
    ["another name", "attacker.example.com"],
    ["a rebinding name", "localhost.attacker.example.com"],
    ["no header", undefined],
  ])("refuses %s", (_label, host) => {
    expect(isAllowedHost(host, LOOPBACK_NAMES)).toBe(false);
  });
});

describe("isAllowedOrigin", () => {
  it("allows a request with no Origin, as non-browser clients send", () => {
    expect(isAllowedOrigin(undefined, LOOPBACK_NAMES)).toBe(true);
  });

  it("allows an Origin on an allowed host name", () => {
    expect(isAllowedOrigin("http://localhost:5173", LOOPBACK_NAMES)).toBe(true);
  });

  it.each(["https://attacker.example.com", "null", "not a url"])(
    "refuses the Origin %s",
    (origin) => {
      expect(isAllowedOrigin(origin, LOOPBACK_NAMES)).toBe(false);
    },
  );
});
