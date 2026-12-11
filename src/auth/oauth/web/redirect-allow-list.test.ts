import { describe, expect, it } from "vitest";
import { DEFAULT_REDIRECT_URIS, RedirectAllowList } from "./redirect-allow-list.js";

describe("RedirectAllowList", () => {
  const allowList = new RedirectAllowList(["https://client.example.com/callback"]);

  it.each([
    ...DEFAULT_REDIRECT_URIS,
    "https://client.example.com/callback",
    "http://localhost:54321/callback",
    "http://127.0.0.1:8080/callback",
  ])("allows %s", (uri) => {
    expect(allowList.allows(uri)).toBe(true);
  });

  it.each([
    ["a look-alike host", "https://claude.ai.attacker.example/api/mcp/auth_callback"],
    ["a look-alike loopback host", "http://localhost.attacker.example/callback"],
    ["another path", "https://claude.ai/api/mcp/auth_callback/x"],
    ["a query", "https://claude.ai/api/mcp/auth_callback?x=1"],
    ["https on a loopback entry", "https://localhost:443/callback"],
    ["another loopback host than the entry", "http://[::1]:8080/callback"],
    ["a loopback port with another path", "http://localhost:8080/other"],
    ["a loopback user name", "http://attacker@localhost:8080/callback"],
    ["a loopback dot segment", "http://localhost:8080/x/../callback"],
    ["an upper-case loopback host", "http://LOCALHOST:8080/callback"],
    ["an empty loopback query", "http://localhost:8080/callback?"],
    ["a port on a hosted entry", "https://claude.ai:8443/api/mcp/auth_callback"],
    ["something that is not a URL", "not a url"],
  ])("refuses %s", (_label, uri) => {
    expect(allowList.allows(uri)).toBe(false);
  });

  it("allows a client only when every one of its redirect URIs is allowed", () => {
    expect(
      allowList.allowsEvery(["http://localhost:1/callback", "http://127.0.0.1:2/callback"]),
    ).toBe(true);
    expect(
      allowList.allowsEvery(["http://localhost:1/callback", "https://attacker.example/"]),
    ).toBe(false);
    expect(allowList.allowsEvery([])).toBe(false);
  });

  it("allows only the defaults when nothing is added", () => {
    expect(new RedirectAllowList().allows("https://client.example.com/callback")).toBe(false);
  });
});
