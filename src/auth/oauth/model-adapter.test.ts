import type { Adapter } from "oidc-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import {
  MAX_ACCESS_TOKENS_PER_GRANT,
  MAX_GRANTS,
  MAX_INTERACTIONS,
  MAX_REGISTERED_CLIENTS,
  OAuthStorageLimitError,
} from "./storage-limits.js";

const START_MS = 1_800_000_000_000;
const MILLISECONDS_PER_SECOND = 1000;
const TEN_MINUTES_S = 600;
const ONE_HOUR_S = 3600;

/** A clock the test moves by hand. */
class FakeClock {
  private current = START_MS;

  /** The current time in milliseconds. */
  readonly now = (): number => this.current;

  /** Moves the clock forward. */
  advanceSeconds(seconds: number): void {
    this.current += seconds * MILLISECONDS_PER_SECOND;
  }
}

describe("createModelAdapterFactory", () => {
  let store: TemporaryOAuthStore;
  let clock: FakeClock;
  let adapterFor: (name: string) => Adapter;

  beforeEach(() => {
    store = openTemporaryOAuthStore();
    clock = new FakeClock();
    adapterFor = createModelAdapterFactory({ database: store.database, now: clock.now });
  });

  afterEach(() => {
    store.remove();
  });

  it("refuses a model the store does not keep, naming only the model", () => {
    expect(() => adapterFor("DeviceCode")).toThrow(
      "The OAuth store does not keep DeviceCode records",
    );
  });

  it("uses the real clock when none is given", async () => {
    const adapter = createModelAdapterFactory({ database: store.database })("Grant");

    await adapter.upsert("grant", { clientId: "client" }, ONE_HOUR_S);

    expect(await adapter.find("grant")).toEqual({ clientId: "client" });
  });

  it("finds a stored record by its id until it expires", async () => {
    const tokens = adapterFor("AccessToken");
    await tokens.upsert("token-value", { jti: "token-value", grantId: "grant" }, TEN_MINUTES_S);

    const found = await tokens.find("token-value");
    clock.advanceSeconds(TEN_MINUTES_S);
    const expired = await tokens.find("token-value");

    expect(found).toEqual({ jti: "token-value", grantId: "grant" });
    expect(expired).toBeUndefined();
  });

  it("keeps a record without an expiry until it is destroyed", async () => {
    const clients = adapterFor("Client");
    await clients.upsert("client", { client_id: "client" });

    clock.advanceSeconds(ONE_HOUR_S * ONE_HOUR_S);
    const found = await clients.find("client");
    await clients.destroy("client");

    expect(found).toEqual({ client_id: "client" });
    expect(await clients.find("client")).toBeUndefined();
  });

  it("marks a consumed record with the time in seconds, and keeps the mark on a later save", async () => {
    const codes = adapterFor("AuthorizationCode");
    await codes.upsert("code-value", { grantId: "grant" }, TEN_MINUTES_S);

    await codes.consume("code-value");
    await codes.upsert("code-value", { grantId: "grant", scope: "orca:observe" }, TEN_MINUTES_S);

    expect(await codes.find("code-value")).toEqual({
      jti: "code-value",
      grantId: "grant",
      scope: "orca:observe",
      consumed: START_MS / MILLISECONDS_PER_SECOND,
    });
  });

  it("finds the newest live session by its uid, without its id", async () => {
    const sessions = adapterFor("Session");
    await sessions.upsert("old-cookie", { uid: "uid", accountId: "old" }, TEN_MINUTES_S);
    clock.advanceSeconds(1);
    await sessions.upsert("new-cookie", { uid: "uid", accountId: "new" }, TEN_MINUTES_S);

    const found = await sessions.findByUid("uid");
    clock.advanceSeconds(TEN_MINUTES_S);
    const expired = await sessions.findByUid("uid");

    expect(found).toEqual({ uid: "uid", accountId: "new" });
    expect(expired).toBeUndefined();
    expect(await sessions.findByUid("unknown")).toBeUndefined();
  });

  it("finds nothing by user code", async () => {
    expect(await adapterFor("Session").findByUserCode("ABCD-EFGH")).toBeUndefined();
  });

  it("revokes one model's records of one grant only", async () => {
    const accessTokens = adapterFor("AccessToken");
    const refreshTokens = adapterFor("RefreshToken");
    await accessTokens.upsert("access-a", { grantId: "a" }, ONE_HOUR_S);
    await accessTokens.upsert("access-b", { grantId: "b" }, ONE_HOUR_S);
    await refreshTokens.upsert("refresh-a", { grantId: "a" }, ONE_HOUR_S);

    await accessTokens.revokeByGrantId("a");

    expect(await accessTokens.find("access-a")).toBeUndefined();
    expect(await accessTokens.find("access-b")).toBeDefined();
    expect(await refreshTokens.find("refresh-a")).toBeDefined();
  });

  it("keeps a grant's newest tokens only, without touching other grants", async () => {
    const tokens = adapterFor("AccessToken");
    await tokens.upsert("other-grant", { grantId: "b" }, ONE_HOUR_S);
    for (let index = 0; index <= MAX_ACCESS_TOKENS_PER_GRANT; index += 1) {
      await tokens.upsert(`token-${index}`, { grantId: "a" }, ONE_HOUR_S);
      clock.advanceSeconds(1);
    }

    const oldest = await tokens.find("token-0");
    const newest = await tokens.find(`token-${MAX_ACCESS_TOKENS_PER_GRANT}`);
    const count = store.database
      .prepare("SELECT COUNT(*) AS count FROM oauth_record WHERE grant_id = 'a'")
      .get();

    expect(oldest).toBeUndefined();
    expect(newest).toBeDefined();
    expect(count).toEqual({ count: MAX_ACCESS_TOKENS_PER_GRANT });
    expect(await tokens.find("other-grant")).toBeDefined();
  });

  it("refuses a new grant when grants are full, and still stores other models", async () => {
    const grants = adapterFor("Grant");
    for (let index = 0; index < MAX_GRANTS; index += 1) {
      await grants.upsert(`grant-${index}`, { clientId: "client" }, ONE_HOUR_S);
    }

    const overflow = grants.upsert("one-more", { clientId: "client" }, ONE_HOUR_S);
    const resave = grants.upsert("grant-0", { clientId: "client", accountId: "a" }, ONE_HOUR_S);
    const token = adapterFor("RefreshToken").upsert("refresh", { grantId: "grant" }, ONE_HOUR_S);

    await expect(overflow).rejects.toThrow(/most Grant records it keeps \(200\)/);
    await expect(overflow).rejects.toThrow(OAuthStorageLimitError);
    await expect(resave).resolves.toBeUndefined();
    await expect(token).resolves.toBeUndefined();
  });

  it("evicts the oldest authorization request when they are full", async () => {
    const interactions = adapterFor("Interaction");
    for (let index = 0; index < MAX_INTERACTIONS; index += 1) {
      await interactions.upsert(`interaction-${index}`, {}, TEN_MINUTES_S);
    }

    await interactions.upsert("one-more", {}, TEN_MINUTES_S);

    expect(await interactions.find("interaction-0")).toBeUndefined();
    expect(await interactions.find("interaction-1")).toBeDefined();
    expect(await interactions.find("one-more")).toBeDefined();
  });

  it("makes room in a full model by removing its expired records", async () => {
    const interactions = adapterFor("Interaction");
    for (let index = 0; index < MAX_INTERACTIONS; index += 1) {
      await interactions.upsert(`interaction-${index}`, {}, TEN_MINUTES_S);
    }
    clock.advanceSeconds(TEN_MINUTES_S);

    await interactions.upsert("after-expiry", {}, TEN_MINUTES_S);

    expect(await interactions.find("after-expiry")).toBeDefined();
  });

  it("evicts the oldest registration without a grant, keeping older ones that have one", async () => {
    const clients = adapterFor("Client");
    for (let index = 0; index < MAX_REGISTERED_CLIENTS; index += 1) {
      await clients.upsert(`client-${index}`, { client_id: `client-${index}` });
    }
    await adapterFor("Grant").upsert("grant", { clientId: "client-0" }, ONE_HOUR_S);

    await clients.upsert("one-more", { client_id: "one-more" });

    expect(await clients.find("client-0")).toBeDefined();
    expect(await clients.find("client-1")).toBeUndefined();
    expect(await clients.find("one-more")).toBeDefined();
  });

  it("refuses a registration when every registered client has a grant", async () => {
    const clients = adapterFor("Client");
    for (let index = 0; index < MAX_REGISTERED_CLIENTS; index += 1) {
      await clients.upsert(`client-${index}`, { client_id: `client-${index}` });
      await adapterFor("Grant").upsert(`grant-${index}`, { clientId: `client-${index}` });
    }

    const overflow = clients.upsert("one-more", { client_id: "one-more" });

    await expect(overflow).rejects.toThrow(/most Client records it keeps \(100\)/);
  });
});
