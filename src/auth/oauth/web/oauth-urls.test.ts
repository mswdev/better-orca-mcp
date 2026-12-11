import { describe, expect, it } from "vitest";
import { oauthUrlsFor } from "./oauth-urls.js";

describe("oauthUrlsFor", () => {
  it("builds the issuer, resource and resource metadata from the public origin", () => {
    const urls = oauthUrlsFor("https://orca.example.com/");

    expect(urls.issuer).toBe("https://orca.example.com");
    expect(urls.resource).toBe("https://orca.example.com/mcp");
    expect(urls.resourceMetadata).toBe(
      "https://orca.example.com/.well-known/oauth-protected-resource/mcp",
    );
    expect(urls.origin.host).toBe("orca.example.com");
  });

  it("keeps a port", () => {
    expect(oauthUrlsFor("http://127.0.0.1:3000").resource).toBe("http://127.0.0.1:3000/mcp");
  });
});
