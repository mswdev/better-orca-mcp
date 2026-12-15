import { afterEach, describe, expect, it } from "vitest";
import { authorizationUrl, pkcePair } from "../../../../test-support/oauth/oauth-requests.js";
import {
  type OAuthTestServer,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import {
  consentPage,
  messagePage,
  renderLibraryError,
  TIER_DESCRIPTIONS,
} from "./interaction-page.js";

const HOSTILE = `<script>x</script>"'&`;
const ESCAPED = "&lt;script&gt;x&lt;/script&gt;&quot;&#39;&amp;";
const servers: OAuthTestServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

describe("consentPage", () => {
  it("escapes every value it shows", () => {
    const page = consentPage({
      status: 200,
      formToken: HOSTILE,
      clientId: HOSTILE,
      clientName: HOSTILE,
      metadataHost: HOSTILE,
      redirectUri: `https://app.example.com/callback?q=${HOSTILE}`,
      tiers: ["observe"],
      notice: HOSTILE,
    });

    expect(page.html).not.toContain("<script>");
    expect(page.html.split(ESCAPED).length - 1).toBe(6);
  });

  it("says when the client gave no name, and warns about a callback on this computer", () => {
    const page = consentPage({
      status: 200,
      formToken: "token",
      clientId: "client-1",
      redirectUri: "http://127.0.0.1:61234/callback",
      tiers: ["observe", "full"],
    });

    expect(page.html).toContain("(no name given)");
    expect(page.html).toContain("on your own computer");
    expect(page.html).toContain(TIER_DESCRIPTIONS.full);
    expect(page.formTargets).toEqual(["'self'", "http://127.0.0.1:61234"]);
  });

  it("says the full-confirm confirmation guards against the model, not the client", () => {
    const page = consentPage({
      status: 200,
      formToken: "token",
      clientId: "client-1",
      redirectUri: "http://127.0.0.1:61234/callback",
      tiers: ["full-confirm"],
    });

    expect(page.html).toContain("a confirmation the client asks for");
    expect(page.html).toContain("guards against the model, not against the client itself");
  });

  it("does not warn about a hosted callback", () => {
    const page = consentPage({
      status: 200,
      formToken: "token",
      clientId: "client-1",
      redirectUri: "https://app.example.com/callback",
      tiers: ["observe"],
    });

    expect(page.html).not.toContain("on your own computer");
  });
});

describe("messagePage", () => {
  it("escapes its title and message, and allows no form", () => {
    const page = messagePage(400, HOSTILE, HOSTILE);

    expect(page.html).not.toContain("<script>");
    expect(page.formTargets).toBeUndefined();
  });
});

describe("renderLibraryError", () => {
  it("shows the error code when there is no description", () => {
    const set: Record<string, string>[] = [];
    const context = { set: (headers: Record<string, string>) => set.push(headers), body: "" };

    renderLibraryError(
      context as never,
      { error: "invalid_request" },
      new Error("invalid_request"),
    );

    expect(context.body).toContain("<p>invalid_request</p>");
    expect(set[0]?.["cache-control"]).toBe("no-store");
  });
});

describe("the library's error page", () => {
  it("is replaced by ours, with the page headers and no remote resources", async () => {
    const server = await startOAuthTestServer();
    servers.push(server);

    // An allowed redirect URI that the client did not register: the library cannot return the
    // error to the client, so it shows its error page.
    const url = authorizationUrl(server.origin, pkcePair(), {
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    });
    const response = await fetch(url, { headers: { accept: "text/html" } });
    const html = await response.text();

    expect(response.status).toBe(400);
    expect(html).toContain("<h1>Sign-in failed</h1>");
    expect(html).not.toMatch(/<link|<script|https:\/\//);
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
