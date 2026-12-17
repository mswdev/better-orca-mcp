import type { Adapter } from "oidc-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  consumedRefreshTokenCounts,
  countConsumedRefreshTokens,
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import {
  clientHoldsGrant,
  listGrants,
  nameGrantClient,
  revokeAllGrants,
  revokeGrant,
} from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";

const START_MS = 1_800_000_000_000;
const ONE_HOUR_S = 3600;
const ONE_DAY_S = 24 * ONE_HOUR_S;
const RESOURCE = "https://orca.example.com/mcp";

describe("grant records", () => {
  let store: TemporaryOAuthStore;
  let adapterFor: (name: string) => Adapter;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
    adapterFor = createModelAdapterFactory({ database: store.database, now: () => START_MS });
  });

  afterEach(() => {
    const { kept, counted } = consumedRefreshTokenCounts(store.database);
    store.remove();
    // Whatever was removed, the counts the database keeps match its rows.
    expect(kept).toEqual(counted);
  });

  /** A grant with one live access token, one live and one used refresh token, and a code. */
  async function grantWithTokens(grantId: string, clientId: string): Promise<void> {
    const payload = { clientId, resources: { [RESOURCE]: "orca:message " } };
    await adapterFor("Grant").upsert(grantId, payload, ONE_DAY_S);
    await adapterFor("AccessToken").upsert(`${grantId}-access`, { grantId, clientId }, ONE_HOUR_S);
    await adapterFor("RefreshToken").upsert(`${grantId}-old`, { grantId, clientId }, ONE_DAY_S);
    await adapterFor("RefreshToken").consume(`${grantId}-old`);
    await adapterFor("RefreshToken").upsert(`${grantId}-new`, { grantId, clientId }, ONE_DAY_S);
    await adapterFor("AuthorizationCode").upsert(`${grantId}-code`, { grantId }, ONE_HOUR_S);
  }

  it("lists each live grant with its client, scopes, times and live token count", async () => {
    await grantWithTokens("grant-a", "https://client.example.com/oauth/client.json");
    await adapterFor("Grant").upsert("expired", { clientId: "client" }, ONE_HOUR_S);

    const grants = listGrants(store.database, START_MS + ONE_HOUR_S * 1000);

    expect(grants).toEqual([
      {
        grantId: "grant-a",
        clientId: "https://client.example.com/oauth/client.json",
        resourceScopes: { [RESOURCE]: ["orca:message"] },
        createdAt: START_MS,
        expiresAt: START_MS + ONE_DAY_S * 1000,
        liveTokenCount: 1,
      },
    ]);
  });

  it("lists a grant that never expires, or has no scopes, or cannot be read", async () => {
    await adapterFor("Grant").upsert("forever", { clientId: "client" });
    await adapterFor("Grant").upsert("unreadable", { clientId: "client" }, ONE_DAY_S);
    store.database
      .prepare("UPDATE oauth_record SET payload = 'not json' WHERE record_key = 'unreadable'")
      .run();

    const grants = listGrants(store.database, START_MS);

    expect(grants).toEqual([
      {
        grantId: "forever",
        clientId: "client",
        resourceScopes: {},
        createdAt: START_MS,
        liveTokenCount: 0,
      },
      expect.objectContaining({ grantId: "unreadable", resourceScopes: {} }),
    ]);
  });

  it("revokes one grant with every token and code of it", async () => {
    await grantWithTokens("grant-a", "client-a");
    await grantWithTokens("grant-b", "client-b");

    const revoked = revokeGrant(store.database, "grant-a", START_MS);

    expect(revoked).toBe(true);
    expect(await adapterFor("AccessToken").find("grant-a-access")).toBeUndefined();
    expect(await adapterFor("RefreshToken").find("grant-a-new")).toBeUndefined();
    expect(await adapterFor("AuthorizationCode").find("grant-a-code")).toBeUndefined();
    expect(countConsumedRefreshTokens(store.database, "grant-a")).toBe(0);
    expect(countConsumedRefreshTokens(store.database, "grant-b")).toBe(1);
    expect(listGrants(store.database, START_MS).map((grant) => grant.grantId)).toEqual(["grant-b"]);
  });

  it("names a grant's client, and keeps the name when the provider saves the grant again", async () => {
    await grantWithTokens("grant-a", "client-a");

    const named = nameGrantClient(store.database, "grant-a", "Example client");
    await adapterFor("Grant").upsert("grant-a", { clientId: "client-a" }, ONE_DAY_S);

    expect(named).toBe(true);
    expect(listGrants(store.database, START_MS)[0]?.clientName).toBe("Example client");
  });

  it("keeps the client's name cleaned", async () => {
    await grantWithTokens("grant-a", "client-a");

    nameGrantClient(store.database, "grant-a", "Example\u202E client\n");

    expect(listGrants(store.database, START_MS)[0]?.clientName).toBe("Example client");
  });

  it.each([
    ["an unknown grant", "unknown", "Example client"],
    ["a name with nothing printable", "grant-a", "\u200B"],
  ])("names no client for %s", async (_label, grantId, name) => {
    await grantWithTokens("grant-a", "client-a");

    expect(nameGrantClient(store.database, grantId, name)).toBe(false);
    expect(listGrants(store.database, START_MS)[0]?.clientName).toBeUndefined();
  });

  it("tells a client that holds an unexpired grant from one that does not", async () => {
    const approved = "https://client.example.com/oauth/approved.json";
    const lapsed = "https://client.example.com/oauth/lapsed.json";
    await adapterFor("Grant").upsert("live", { clientId: approved }, ONE_DAY_S);
    await adapterFor("Grant").upsert("expired", { clientId: lapsed }, ONE_HOUR_S);
    const later = START_MS + ONE_HOUR_S * 1000;

    expect(clientHoldsGrant(store.database, approved, later)).toBe(true);
    expect(clientHoldsGrant(store.database, lapsed, later)).toBe(false);
    expect(
      clientHoldsGrant(store.database, "https://client.example.com/oauth/never.json", later),
    ).toBe(false);
  });

  it("reports an unknown grant", () => {
    expect(revokeGrant(store.database, "unknown", START_MS)).toBe(false);
  });

  it("revokes every grant and reports how many there were", async () => {
    await grantWithTokens("grant-a", "client-a");
    await grantWithTokens("grant-b", "client-b");
    await adapterFor("Client").upsert("client-a", { client_id: "client-a" });

    const revoked = revokeAllGrants(store.database, START_MS);

    expect(revoked).toBe(2);
    expect(listGrants(store.database, START_MS)).toEqual([]);
    expect(await adapterFor("AccessToken").find("grant-b-access")).toBeUndefined();
    expect(countConsumedRefreshTokens(store.database)).toBe(0);
    expect(await adapterFor("Client").find("client-a")).toBeDefined();
  });
});
