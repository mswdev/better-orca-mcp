import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  consumedRefreshTokenCounts,
  countConsumedRefreshTokens,
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import { revokeGrant } from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import { sweepOAuthRecords } from "./record-sweep.js";
import { UNUSED_CLIENT_RETENTION_MS, UNUSED_GRANT_RETENTION_MS } from "./storage-limits.js";

const START_MS = 1_800_000_000_000;
const TEN_MINUTES_S = 600;
const MILLISECONDS_PER_SECOND = 1000;
const TEN_MINUTES_MS = TEN_MINUTES_S * MILLISECONDS_PER_SECOND;
const ONE_MINUTE_S = 60;
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;

describe("sweepOAuthRecords", () => {
  let store: TemporaryOAuthStore;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
  });

  afterEach(() => {
    const { kept, counted } = consumedRefreshTokenCounts(store.database);
    store.remove();
    // Whatever was removed, the counts the database keeps match its rows.
    expect(kept).toEqual(counted);
  });

  /** Adapters whose clock reads `time`. */
  function adaptersAt(time: number) {
    const adapterFor = createModelAdapterFactory({ database: store.database, now: () => time });
    return {
      tokens: adapterFor("AccessToken"),
      refreshTokens: adapterFor("RefreshToken"),
      codes: adapterFor("AuthorizationCode"),
      clients: adapterFor("Client"),
      grants: adapterFor("Grant"),
    };
  }

  /** The record keys of one model. */
  function keysOf(model: string): string[] {
    const rows = store.database
      .prepare("SELECT record_key FROM oauth_record WHERE model = ? ORDER BY record_key")
      .all(model) as Array<{ record_key: string }>;
    return rows.map((row) => row.record_key);
  }

  it("removes expired records and keeps live ones and those that never expire", async () => {
    const { tokens, grants } = adaptersAt(START_MS);
    await tokens.upsert("short", { grantId: "grant" }, TEN_MINUTES_S);
    await tokens.upsert("long", { grantId: "grant" }, 2 * TEN_MINUTES_S);
    await grants.upsert("grant", { clientId: "client" });

    const result = sweepOAuthRecords(store.database, START_MS + TEN_MINUTES_MS);

    expect(result).toEqual({ expiredRecords: 1, unusedClients: 0, unusedGrants: 0 });
    expect(keysOf("AccessToken")).toHaveLength(1);
    expect(keysOf("Grant")).toEqual(["grant"]);
  });

  it("removes registered clients without a grant once the retention period has passed", async () => {
    const { clients, grants, refreshTokens } = adaptersAt(START_MS);
    await clients.upsert("abandoned", { client_id: "abandoned" });
    await clients.upsert("approved", { client_id: "approved" });
    await grants.upsert("grant", { clientId: "approved" });
    await refreshTokens.upsert("live", { grantId: "grant" }, THIRTY_DAYS_S);
    await adaptersAt(START_MS + 1).clients.upsert("recent", { client_id: "recent" });

    const result = sweepOAuthRecords(store.database, START_MS + UNUSED_CLIENT_RETENTION_MS);

    expect(result).toEqual({ expiredRecords: 0, unusedClients: 1, unusedGrants: 0 });
    expect(keysOf("Client")).toEqual(["approved", "recent"]);
  });

  it("keeps a client for the retention period after its grant is revoked", async () => {
    const { clients, grants } = adaptersAt(START_MS);
    await clients.upsert("revoked", { client_id: "revoked" });
    await grants.upsert("grant", { clientId: "revoked" });
    const revokedAt = START_MS + 2 * UNUSED_CLIENT_RETENTION_MS;
    revokeGrant(store.database, "grant", revokedAt);

    const soonAfter = sweepOAuthRecords(store.database, revokedAt + 1);
    const later = sweepOAuthRecords(store.database, revokedAt + UNUSED_CLIENT_RETENTION_MS);

    expect(soonAfter.unusedClients).toBe(0);
    expect(later.unusedClients).toBe(1);
  });

  it("keeps a client for the retention period after its grant expires", async () => {
    const { clients, grants } = adaptersAt(START_MS);
    await clients.upsert("expiring", { client_id: "expiring" });
    await grants.upsert("grant", { clientId: "expiring" }, TEN_MINUTES_S);
    const expiredAt = START_MS + 2 * UNUSED_CLIENT_RETENTION_MS;

    const atExpiry = sweepOAuthRecords(store.database, expiredAt);
    const later = sweepOAuthRecords(store.database, expiredAt + UNUSED_CLIENT_RETENTION_MS);

    expect(atExpiry).toEqual({ expiredRecords: 1, unusedClients: 0, unusedGrants: 0 });
    expect(later.unusedClients).toBe(1);
  });

  it("removes an expired grant's used refresh tokens with it, and only then", async () => {
    const { grants, refreshTokens } = adaptersAt(START_MS);
    await grants.upsert("short", { clientId: "client" }, TEN_MINUTES_S);
    await grants.upsert("long", { clientId: "client" }, THIRTY_DAYS_S);
    for (const grantId of ["short", "long"]) {
      await refreshTokens.upsert(`${grantId}-used`, { grantId }, THIRTY_DAYS_S);
      await refreshTokens.consume(`${grantId}-used`);
      await refreshTokens.upsert(`${grantId}-live`, { grantId }, THIRTY_DAYS_S);
    }

    const beforeExpiry = sweepOAuthRecords(store.database, START_MS + TEN_MINUTES_MS - 1);
    const kept = countConsumedRefreshTokens(store.database);
    sweepOAuthRecords(store.database, START_MS + TEN_MINUTES_MS);

    expect(beforeExpiry.expiredRecords).toBe(0);
    expect(kept).toBe(2);
    expect(countConsumedRefreshTokens(store.database, "short")).toBe(0);
    expect(countConsumedRefreshTokens(store.database, "long")).toBe(1);
  });

  describe("grants that nothing can use any more", () => {
    it("keeps one just approved, whose code is not yet issued, until the margin has passed", async () => {
      await adaptersAt(START_MS).grants.upsert("grant", { clientId: "client" }, THIRTY_DAYS_S);

      const justBefore = sweepOAuthRecords(
        store.database,
        START_MS + UNUSED_GRANT_RETENTION_MS - 1,
      );
      const atMargin = sweepOAuthRecords(store.database, START_MS + UNUSED_GRANT_RETENTION_MS);

      expect(justBefore.unusedGrants).toBe(0);
      expect(atMargin.unusedGrants).toBe(1);
      expect(keysOf("Grant")).toEqual([]);
    });

    it("removes one whose client revoked its tokens, with the used ones left", async () => {
      const { grants, refreshTokens } = adaptersAt(START_MS);
      await grants.upsert("grant", { clientId: "client" }, THIRTY_DAYS_S);
      await refreshTokens.upsert("rotated", { grantId: "grant" }, THIRTY_DAYS_S);
      await refreshTokens.consume("rotated");

      const result = sweepOAuthRecords(store.database, START_MS + UNUSED_GRANT_RETENTION_MS);

      expect(result).toEqual({ expiredRecords: 0, unusedClients: 0, unusedGrants: 1 });
      expect(keysOf("Grant")).toEqual([]);
      expect(keysOf("RefreshToken")).toEqual([]);
      expect(countConsumedRefreshTokens(store.database)).toBe(0);
    });

    it("keeps one with a live refresh token and no access token", async () => {
      const { grants, refreshTokens } = adaptersAt(START_MS);
      await grants.upsert("grant", { clientId: "client" }, THIRTY_DAYS_S);
      await refreshTokens.upsert("live", { grantId: "grant" }, THIRTY_DAYS_S);

      const result = sweepOAuthRecords(store.database, START_MS + 2 * UNUSED_GRANT_RETENTION_MS);

      expect(result.unusedGrants).toBe(0);
      expect(keysOf("Grant")).toEqual(["grant"]);
    });

    it("keeps an old one while a code just issued for it is live", async () => {
      await adaptersAt(START_MS).grants.upsert("grant", { clientId: "client" }, THIRTY_DAYS_S);
      const issuedAt = START_MS + 2 * UNUSED_GRANT_RETENTION_MS;
      await adaptersAt(issuedAt).codes.upsert("code", { grantId: "grant" }, ONE_MINUTE_S);

      const whileLive = sweepOAuthRecords(store.database, issuedAt + 1);
      const afterExpiry = sweepOAuthRecords(
        store.database,
        issuedAt + ONE_MINUTE_S * MILLISECONDS_PER_SECOND,
      );

      expect(whileLive.unusedGrants).toBe(0);
      expect(afterExpiry.unusedGrants).toBe(1);
    });

    it("keeps an old one whose refresh token was used within the margin, as in a refresh", async () => {
      const { grants, refreshTokens } = adaptersAt(START_MS);
      await grants.upsert("grant", { clientId: "client" }, THIRTY_DAYS_S);
      await refreshTokens.upsert("rotating", { grantId: "grant" }, THIRTY_DAYS_S);
      const usedAt = START_MS + 2 * UNUSED_GRANT_RETENTION_MS;
      await adaptersAt(usedAt).refreshTokens.consume("rotating");

      const midRefresh = sweepOAuthRecords(store.database, usedAt + 1);
      const marginLater = sweepOAuthRecords(store.database, usedAt + UNUSED_GRANT_RETENTION_MS);

      expect(midRefresh.unusedGrants).toBe(0);
      expect(marginLater.unusedGrants).toBe(1);
    });
  });
});
