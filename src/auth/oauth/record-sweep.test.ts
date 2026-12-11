import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import { revokeGrant } from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import { sweepOAuthRecords } from "./record-sweep.js";
import { UNUSED_CLIENT_RETENTION_MS } from "./storage-limits.js";

const START_MS = 1_800_000_000_000;
const TEN_MINUTES_S = 600;
const TEN_MINUTES_MS = TEN_MINUTES_S * 1000;

describe("sweepOAuthRecords", () => {
  let store: TemporaryOAuthStore;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
  });

  afterEach(() => {
    store.remove();
  });

  /** Adapters whose clock reads `time`. */
  function adaptersAt(time: number) {
    const adapterFor = createModelAdapterFactory({ database: store.database, now: () => time });
    return {
      tokens: adapterFor("AccessToken"),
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

    expect(result).toEqual({ expiredRecords: 1, unusedClients: 0 });
    expect(keysOf("AccessToken")).toHaveLength(1);
    expect(keysOf("Grant")).toEqual(["grant"]);
  });

  it("removes registered clients without a grant once the retention period has passed", async () => {
    const { clients, grants } = adaptersAt(START_MS);
    await clients.upsert("abandoned", { client_id: "abandoned" });
    await clients.upsert("approved", { client_id: "approved" });
    await grants.upsert("grant", { clientId: "approved" });
    await adaptersAt(START_MS + 1).clients.upsert("recent", { client_id: "recent" });

    const result = sweepOAuthRecords(store.database, START_MS + UNUSED_CLIENT_RETENTION_MS);

    expect(result).toEqual({ expiredRecords: 0, unusedClients: 1 });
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

    expect(atExpiry).toEqual({ expiredRecords: 1, unusedClients: 0 });
    expect(later.unusedClients).toBe(1);
  });
});
