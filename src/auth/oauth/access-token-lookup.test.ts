import type { AdapterPayload } from "oidc-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import { findLiveAccessToken } from "./access-token-lookup.js";
import { nameGrantClient } from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";

const START_S = 1_800_000_000;
const START_MS = START_S * 1000;
const ONE_HOUR_S = 3600;
const ONE_HOUR_MS = ONE_HOUR_S * 1000;
const TOKEN = "fake-access-token-value-0123456789";
const RESOURCE = "https://orca.example.com/mcp";

describe("findLiveAccessToken", () => {
  let store: TemporaryOAuthStore;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
  });

  afterEach(() => {
    store.remove();
  });

  /** Stores a grant and one access token of it with the given payload overrides. */
  async function storeToken(overrides: AdapterPayload = {}, grantTtl: number = ONE_HOUR_S) {
    const adapterFor = createModelAdapterFactory({ database: store.database, now: () => START_MS });
    await adapterFor("Grant").upsert("grant", { clientId: "client" }, grantTtl);
    const payload = {
      jti: TOKEN,
      kind: "AccessToken",
      clientId: "client",
      grantId: "grant",
      exp: START_S + ONE_HOUR_S,
      scope: "orca:full-confirm",
      aud: RESOURCE,
      ...overrides,
    };
    await adapterFor("AccessToken").upsert(TOKEN, payload, ONE_HOUR_S);
    return adapterFor;
  }

  it("finds a live token's client, grant, scopes, audiences and expiry", async () => {
    await storeToken();

    const token = findLiveAccessToken(store.database, TOKEN, START_MS);

    expect(token).toEqual({
      clientId: "client",
      grantId: "grant",
      scopes: ["orca:full-confirm"],
      audiences: [RESOURCE],
      expiresAt: START_MS + ONE_HOUR_MS,
    });
  });

  it("names the client as its grant records it", async () => {
    await storeToken();
    nameGrantClient(store.database, "grant", "Example client");

    const token = findLiveAccessToken(store.database, TOKEN, START_MS);

    expect(token?.clientName).toBe("Example client");
  });

  it("reads a token without scope or audience, and one with several audiences", async () => {
    await storeToken({ scope: undefined, aud: [RESOURCE, "https://other.example.com"] });

    const token = findLiveAccessToken(store.database, TOKEN, START_MS);

    expect(token?.scopes).toEqual([]);
    expect(token?.audiences).toEqual([RESOURCE, "https://other.example.com"]);
  });

  it("finds no audience when the token names none", async () => {
    await storeToken({ aud: undefined, scope: "orca:observe  offline_access" });

    const token = findLiveAccessToken(store.database, TOKEN, START_MS);

    expect(token?.audiences).toEqual([]);
    expect(token?.scopes).toEqual(["orca:observe", "offline_access"]);
  });

  it("refuses an unknown token", async () => {
    await storeToken();

    expect(findLiveAccessToken(store.database, `${TOKEN}x`, START_MS)).toBeUndefined();
  });

  it("refuses a token once its record has expired", async () => {
    await storeToken();

    expect(findLiveAccessToken(store.database, TOKEN, START_MS + ONE_HOUR_MS)).toBeUndefined();
  });

  it("refuses a token whose own expiry has passed before its record's", async () => {
    await storeToken({ exp: START_S });

    expect(findLiveAccessToken(store.database, TOKEN, START_MS)).toBeUndefined();
  });

  it("refuses a used token", async () => {
    const adapterFor = await storeToken();
    await adapterFor("AccessToken").consume(TOKEN);

    expect(findLiveAccessToken(store.database, TOKEN, START_MS)).toBeUndefined();
  });

  it("refuses a token whose grant has been removed or has expired", async () => {
    const adapterFor = await storeToken({}, ONE_HOUR_S / 2);

    const afterGrantExpiry = findLiveAccessToken(store.database, TOKEN, START_MS + ONE_HOUR_MS / 2);
    await adapterFor("Grant").destroy("grant");
    const afterRemoval = findLiveAccessToken(store.database, TOKEN, START_MS);

    expect(afterGrantExpiry).toBeUndefined();
    expect(afterRemoval).toBeUndefined();
  });

  it.each([
    ["bound to a DPoP key", { jkt: "thumbprint" }],
    ["bound to a client certificate", { "x5t#S256": "thumbprint" }],
    ["in another format", { format: "jwt" }],
    ["that ends with the login session", { expiresWithSession: true }],
    ["without a client", { clientId: undefined }],
  ])("refuses a token %s", async (_case, overrides) => {
    await storeToken(overrides);

    expect(findLiveAccessToken(store.database, TOKEN, START_MS)).toBeUndefined();
  });
});
