import { describe, expect, it } from "vitest";
import {
  DEFAULT_CLIENT_METADATA_HOSTS,
  findOAuthPublicUrlProblem,
  isLoopbackHost,
  normalizeClientMetadataHost,
} from "./oauth-settings.js";

describe("normalizeClientMetadataHost", () => {
  it("lowercases a DNS name", () => {
    expect(normalizeClientMetadataHost("ChatGPT.com")).toBe("chatgpt.com");
  });

  it("accepts the default hosts", () => {
    const normalized = DEFAULT_CLIENT_METADATA_HOSTS.map(normalizeClientMetadataHost);

    expect(normalized).toEqual(["claude.ai", "chatgpt.com"]);
  });

  it.each([
    ["a single label", "intranet"],
    ["an IPv4 address", "192.0.2.10"],
    ["a wildcard", "*.example.com"],
    ["a port", "client.example.com:8443"],
    ["a label ending in a hyphen", "client-.example.com"],
    ["a name under localhost", "client.localhost"],
  ])("refuses %s", (_case, entry) => {
    expect(normalizeClientMetadataHost(entry)).toBeUndefined();
  });

  it("refuses a name longer than DNS allows", () => {
    const label = "a".repeat(63);
    const tooLong = `${label}.${label}.${label}.${label}.com`;

    expect(normalizeClientMetadataHost(tooLong)).toBeUndefined();
  });
});

describe("findOAuthPublicUrlProblem", () => {
  it("accepts an https origin with or without a trailing slash", () => {
    expect(findOAuthPublicUrlProblem("https://orca.example.com")).toBeUndefined();
    expect(findOAuthPublicUrlProblem("https://orca.example.com/")).toBeUndefined();
  });

  it("accepts http only on a loopback host", () => {
    expect(findOAuthPublicUrlProblem("http://127.0.0.1:3000")).toBeUndefined();
    expect(findOAuthPublicUrlProblem("http://orca.example.com")).toMatch(/must use https:/);
  });

  it("refuses anything beyond the origin", () => {
    expect(findOAuthPublicUrlProblem("https://orca.example.com/mcp")).toMatch(/origin only/);
  });
});

describe("isLoopbackHost", () => {
  it.each(["localhost", "127.0.0.1", "127.10.20.30", "[::1]"])("treats %s as loopback", (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each(["orca.example.com", "192.0.2.10", "[::2]", "localhost.example.com"])(
    "treats %s as reachable from elsewhere",
    (host) => {
      expect(isLoopbackHost(host)).toBe(false);
    },
  );
});
