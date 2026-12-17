import type { DatabaseSync } from "node:sqlite";
import { type Adapter, errors } from "oidc-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addConsumedRefreshTokens,
  consumedRefreshTokenCounts,
  countConsumedRefreshTokens,
  openMemoryOAuthDatabase,
} from "../../test-support/oauth-storage.js";
import { createModelAdapterFactory, type UsedOnceModel } from "./model-adapter.js";

/**
 * Authorization codes: used once, and a second use that the library could not see, because both
 * exchanges found the code unused before either marked it, revokes the grant.
 */

const START_MS = 1_800_000_000_000;
const MILLISECONDS_PER_SECOND = 1000;
const ONE_MINUTE_S = 60;
const ONE_HOUR_S = 3600;
const THIRTY_DAYS_S = 30 * 24 * ONE_HOUR_S;
const GRANT = "grant-a";
const OTHER_GRANT = "grant-b";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const ACCOUNT_ID = "operator";

describe("authorization codes", () => {
  let database: DatabaseSync;
  let replayed: Array<{ grantId: string; model: UsedOnceModel }>;
  let adapterFor: (name: string) => Adapter;

  beforeEach(() => {
    database = openMemoryOAuthDatabase();
    replayed = [];
    adapterFor = createModelAdapterFactory({
      database,
      now: () => START_MS,
      onConcurrentReplay: (grantId, model) => replayed.push({ grantId, model }),
    });
  });

  afterEach(() => {
    const { kept, counted } = consumedRefreshTokenCounts(database);
    database.close();
    expect(kept).toEqual(counted);
  });

  /** Saves a grant with a code, an access token, a refresh token and one used refresh token. */
  async function approve(grantId: string): Promise<void> {
    const grant = { accountId: ACCOUNT_ID, clientId: CLIENT_ID, openid: { scope: "" } };
    await adapterFor("Grant").upsert(grantId, grant, THIRTY_DAYS_S);
    const payload = { grantId, clientId: CLIENT_ID, accountId: ACCOUNT_ID };
    await adapterFor("AuthorizationCode").upsert(codeOf(grantId), payload, ONE_MINUTE_S);
    await adapterFor("AccessToken").upsert(`${grantId}-access`, payload, ONE_HOUR_S);
    await adapterFor("RefreshToken").upsert(`${grantId}-refresh`, payload, THIRTY_DAYS_S);
    const expiresAt = START_MS + THIRTY_DAYS_S * MILLISECONDS_PER_SECOND;
    addConsumedRefreshTokens(database, { grantId, count: 1, expiresAt });
  }

  /** A grant's code as issued. */
  function codeOf(grantId: string): string {
    return `${grantId}-code`;
  }

  /** How many records of any model belong to a grant, the grant's own row included. */
  function recordsOf(grantId: string): number {
    const row = database
      .prepare("SELECT COUNT(*) AS count FROM oauth_record WHERE grant_id = ?1 OR record_key = ?1")
      .get(grantId) as { count: number };
    return row.count;
  }

  it("marks a code used with the time in seconds, once", async () => {
    await approve(GRANT);
    const codes = adapterFor("AuthorizationCode");

    await codes.consume(codeOf(GRANT));

    expect((await codes.find(codeOf(GRANT)))?.consumed).toBe(START_MS / MILLISECONDS_PER_SECOND);
    expect(recordsOf(GRANT)).toBe(4);
    expect(replayed).toEqual([]);
  });

  it("revokes the grant when two exchanges found the code unused and the second uses it", async () => {
    await approve(GRANT);
    await approve(OTHER_GRANT);
    const codes = adapterFor("AuthorizationCode");
    const first = await codes.find(codeOf(GRANT));
    const second = await codes.find(codeOf(GRANT));
    await codes.consume(codeOf(GRANT));

    const late = codes.consume(codeOf(GRANT));

    expect([first?.consumed, second?.consumed]).toEqual([undefined, undefined]);
    await expect(late).rejects.toBeInstanceOf(errors.InvalidGrant);
    await expect(late).rejects.toMatchObject({
      error: "invalid_grant",
      error_detail: "authorization code already used",
    });
    expect(recordsOf(GRANT)).toBe(0);
    expect(countConsumedRefreshTokens(database, GRANT)).toBe(0);
    expect(recordsOf(OTHER_GRANT)).toBe(4);
    expect(countConsumedRefreshTokens(database, OTHER_GRANT)).toBe(1);
    expect(replayed).toEqual([{ grantId: GRANT, model: "AuthorizationCode" }]);
  });

  it("revokes for the second use without being told of it", async () => {
    await approve(GRANT);
    const codes = createModelAdapterFactory({ database, now: () => START_MS })("AuthorizationCode");
    await codes.consume(codeOf(GRANT));

    await expect(codes.consume(codeOf(GRANT))).rejects.toBeInstanceOf(errors.InvalidGrant);

    expect(recordsOf(GRANT)).toBe(0);
  });

  it("refuses a second use of a code without a grant, with nothing to remove", async () => {
    await approve(OTHER_GRANT);
    const codes = adapterFor("AuthorizationCode");
    await codes.upsert("lone-code", { clientId: CLIENT_ID }, ONE_MINUTE_S);
    await codes.consume("lone-code");

    await expect(codes.consume("lone-code")).rejects.toBeInstanceOf(errors.InvalidGrant);

    expect(recordsOf(OTHER_GRANT)).toBe(4);
    expect(replayed).toEqual([]);
  });

  it("refuses a code that expired and was removed after the exchange found it, keeping its grant", async () => {
    await approve(GRANT);
    const codes = adapterFor("AuthorizationCode");
    const found = await codes.find(codeOf(GRANT));
    database.prepare("DELETE FROM oauth_record WHERE model = 'AuthorizationCode'").run();

    const late = codes.consume(codeOf(GRANT));

    expect(found?.consumed).toBeUndefined();
    await expect(late).rejects.toMatchObject({
      error: "invalid_grant",
      error_detail: "authorization code not found",
    });
    expect(recordsOf(GRANT)).toBe(3);
    expect(replayed).toEqual([]);
  });
});
