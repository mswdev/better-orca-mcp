import type { KoaContextWithOIDC } from "oidc-provider";
import { describe, expect, it } from "vitest";
import { MAX_INTERACTIONS, MAX_REGISTERED_CLIENTS } from "../../storage-limits.js";
import { oauthUrlsFor } from "../oauth-urls.js";
import { RedirectAllowList } from "../redirect-allow-list.js";
import {
  CEILING_WINDOW_MS,
  MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_MINUTE,
} from "../request-ceiling.js";
import { renderLibraryError } from "./interaction-page.js";
import {
  createProviderConfiguration,
  INTERACTION_TTL_SECONDS,
  limitDocumentFetches,
  OPERATOR_ACCOUNT_ID,
} from "./provider-configuration.js";

const MILLISECONDS_PER_SECOND = 1000;
const context = {} as KoaContextWithOIDC;

/** The configuration with fake keys and no storage. */
function configuration(clientMetadataHosts: readonly string[] = []) {
  return createProviderConfiguration({
    urls: oauthUrlsFor("https://orca.example.com"),
    serverTier: "full",
    keys: { cookieKeys: ["fake-cookie-key-for-tests"], jwks: { keys: [] } },
    adapter: () => {
      throw new Error("No storage in this test");
    },
    redirects: new RedirectAllowList(),
    clientMetadataHosts,
    dynamicRegistration: false,
    renderError: renderLibraryError,
    fetch: () => Promise.reject(new Error("No network in this test")),
  });
}

describe("createProviderConfiguration", () => {
  it("knows the operator account only", async () => {
    const { findAccount } = configuration();

    const operator = await findAccount?.(context, OPERATOR_ACCOUNT_ID);
    const other = await findAccount?.(context, "someone-else");

    expect(await operator?.claims("id_token", "openid", {}, [])).toEqual({
      sub: OPERATOR_ACCOUNT_ID,
    });
    expect(other).toBeUndefined();
  });

  it("allows no browser origin to call the token endpoints across origins", () => {
    const { clientBasedCORS } = configuration();

    expect(clientBasedCORS?.(context, "https://app.example.com", {} as never)).toBe(false);
  });
});

describe("client metadata documents", () => {
  const settings = () => configuration(["client.example.com"]).features?.clientIdMetadataDocument;

  it.each([
    ["an allowed host", "https://client.example.com/oauth/client.json", true],
    ["an allowed host on another port", "https://client.example.com:8443/oauth/client.json", false],
    ["an allowed host over http", "http://client.example.com/oauth/client.json", false],
    ["another host", "https://elsewhere.example/oauth/client.json", false],
    [
      "a host that ends like an allowed one",
      "https://notclient.example.com/oauth/client.json",
      false,
    ],
    ["something that is not a URL", "not a url", false],
  ])("are fetched only from %s", (_label, clientId, expected) => {
    expect(settings()?.allowFetch?.(context, clientId)).toBe(expected);
  });

  it.each([
    ["one allowed redirect URI", ["http://localhost/callback"], true],
    ["only redirect URIs off the list", ["https://attacker.example/callback"], false],
    ["no redirect URIs", undefined, false],
  ])("are used only with %s", (_label, redirectUris, expected) => {
    const client = redirectUris === undefined ? {} : { redirectUris };

    expect(settings()?.allowClient?.(context, client as never)).toBe(expected);
  });
});

describe("the flood ceilings", () => {
  it("cannot fill the interaction store while a sign-in started before the flood is still open", () => {
    const windowsPerInteraction =
      (INTERACTION_TTL_SECONDS * MILLISECONDS_PER_SECOND) / CEILING_WINDOW_MS;

    // A fixed window lets a full window through at its start and another at the next: one extra.
    expect(MAX_NEW_AUTHORIZATIONS_PER_MINUTE * (windowsPerInteraction + 1)).toBeLessThan(
      MAX_INTERACTIONS,
    );
  });

  it("cannot evict a registered client while its first sign-in is still open", () => {
    const windowsPerInteraction =
      (INTERACTION_TTL_SECONDS * MILLISECONDS_PER_SECOND) / CEILING_WINDOW_MS;

    expect(MAX_NEW_REGISTRATIONS_PER_MINUTE * (windowsPerInteraction + 1)).toBeLessThan(
      MAX_REGISTERED_CLIENTS,
    );
  });
});

describe("limitDocumentFetches", () => {
  it("passes the library's URL and options through unchanged while the ceiling has room", async () => {
    const calls: [unknown, unknown][] = [];
    const options = { method: "GET", signal: AbortSignal.timeout(MILLISECONDS_PER_SECOND) };
    const limited = limitDocumentFetches(
      async (input, init) => {
        calls.push([input, init]);
        return new Response("{}");
      },
      { tryTake: () => true },
    );

    await limited("https://client.example.com/oauth/client.json", options);

    expect(calls).toEqual([["https://client.example.com/oauth/client.json", options]]);
    expect(calls[0]?.[1]).toBe(options);
  });

  it("fails without fetching once the ceiling is full", async () => {
    let fetches = 0;
    const limited = limitDocumentFetches(
      async () => {
        fetches += 1;
        return new Response("{}");
      },
      { tryTake: () => false },
    );

    await expect(limited("https://client.example.com/oauth/client.json")).rejects.toThrow(
      /Too many client metadata documents/,
    );
    expect(fetches).toBe(0);
  });
});
