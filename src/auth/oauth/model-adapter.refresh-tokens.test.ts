import type { DatabaseSync } from "node:sqlite";
import { type Adapter, errors } from "oidc-provider";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addConsumedRefreshTokens,
  consumedRefreshTokenCounts,
  countConsumedRefreshTokens,
  openMemoryOAuthDatabase,
} from "../../test-support/oauth-storage.js";
import {
  type ConsumedRefreshTokenLimits,
  createModelAdapterFactory,
  type ModelAdapterOptions,
  type UsedOnceModel,
} from "./model-adapter.js";
import { sweepOAuthRecords } from "./record-sweep.js";
import { MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT, OAuthStorageLimitError } from "./storage-limits.js";

/**
 * Refresh tokens through the adapter alone, on an in-memory database: a used token is kept, as
 * its hash, until its grant ends, so presenting it again finds a record marked used however many
 * refreshes ago it was used.
 */

const START_MS = 1_800_000_000_000;
const MILLISECONDS_PER_SECOND = 1000;
const ONE_MINUTE_S = 60;
const ONE_HOUR_S = 3600;
const THIRTY_DAYS_S = 30 * 24 * ONE_HOUR_S;
const GRANT = "grant-a";
const OTHER_GRANT = "grant-b";
const THIRD_GRANT = "grant-c";
const ACCOUNT_ID = "operator";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const RESOURCE = "https://orca.example.com/mcp";
/** The rotations after which the store used to drop a grant's first used token. */
const OLD_TRIM_BOUNDARY = 50;
/** More rotations than a client refreshing every ten minutes makes in a grant's 30 days. */
const MANY_ROTATIONS = 5_000;
const SMALL_GRANT_BOUND: ConsumedRefreshTokenLimits = { perGrant: 3, total: 100 };
const SMALL_TOTAL: ConsumedRefreshTokenLimits = { perGrant: 10, total: 4 };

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

/** The token a grant's chain holds after `index` refreshes. */
function tokenOf(grantId: string, index: number): string {
  return `${grantId}-refresh-token-${index}`;
}

/** A grant as the library saves one: the operator's, for one client, with its scopes. */
function grantPayload(clientId = CLIENT_ID) {
  return {
    accountId: ACCOUNT_ID,
    clientId,
    openid: { scope: "offline_access" },
    resources: { [RESOURCE]: "orca:observe offline_access " },
  };
}

/** How many used tokens a grant has, read from the table directly. */
function usedCount(database: DatabaseSync, grantId: string): number {
  return countConsumedRefreshTokens(database, grantId);
}

/** The used-up mark of every refresh token still in `oauth_record`. */
function liveRows(database: DatabaseSync): unknown[] {
  return database
    .prepare("SELECT consumed_at FROM oauth_record WHERE model = 'RefreshToken'")
    .all()
    .map((row) => ({ ...row }));
}

/** A ceiling the test opens and closes by hand, recording the grants it was asked for. */
class SwitchedCeiling {
  isOpen = true;
  readonly asked: string[] = [];

  /** Lets the refresh through while open. */
  readonly tryTake = (grantId: string): boolean => {
    this.asked.push(grantId);
    return this.isOpen;
  };
}

/** Adds used tokens to a grant directly, faster than refreshing that many times. */
function addUsedTokens(database: DatabaseSync, grantId: string, count: number): void {
  const expiresAt = START_MS + THIRTY_DAYS_S * MILLISECONDS_PER_SECOND;
  addConsumedRefreshTokens(database, { grantId, count, expiresAt });
}

describe("refresh tokens in the store", () => {
  let database: DatabaseSync;
  let clock: FakeClock;
  let reached: string[];
  let replayed: Array<{ grantId: string; model: UsedOnceModel }>;
  let ceiling: SwitchedCeiling;

  beforeEach(() => {
    database = openMemoryOAuthDatabase();
    clock = new FakeClock();
    reached = [];
    replayed = [];
    ceiling = new SwitchedCeiling();
  });

  afterEach(() => {
    const { kept, counted } = consumedRefreshTokenCounts(database);
    database.close();
    // Whatever a test did, the counts the database keeps match its rows.
    expect(kept).toEqual(counted);
  });

  /** The adapter for a model, with the given bounds on used tokens. */
  function adapterFor(model: string, limits?: ConsumedRefreshTokenLimits): Adapter {
    const options: ModelAdapterOptions = {
      database,
      now: clock.now,
      refreshCeiling: ceiling,
      onRefreshBoundReached: (grantId: string) => reached.push(grantId),
      onConcurrentReplay: (grantId: string, model: UsedOnceModel) =>
        replayed.push({ grantId, model }),
    };
    const factory = createModelAdapterFactory(
      limits === undefined ? options : { ...options, consumedRefreshTokenLimits: limits },
    );
    return factory(model);
  }

  /** Saves a code and an access token of a grant, as the library does. */
  async function issueCodeAndAccessToken(grantId: string): Promise<void> {
    const payload = { grantId, clientId: CLIENT_ID, accountId: ACCOUNT_ID };
    await adapterFor("AuthorizationCode").upsert(`${grantId}-code`, payload, ONE_MINUTE_S);
    await adapterFor("AccessToken").upsert(`${grantId}-access-token`, payload, ONE_HOUR_S);
  }

  /** How many records of any model belong to a grant, the grant's own row included. */
  function recordsOf(grantId: string): number {
    const row = database
      .prepare("SELECT COUNT(*) AS count FROM oauth_record WHERE grant_id = ?1 OR record_key = ?1")
      .get(grantId) as { count: number };
    return row.count;
  }

  /** Saves a grant and its first refresh token, as approval and the code exchange do. */
  async function approve(grantId: string, grantTtlSeconds = THIRTY_DAYS_S): Promise<void> {
    await adapterFor("Grant").upsert(grantId, grantPayload(), grantTtlSeconds);
    await adapterFor("RefreshToken").upsert(
      tokenOf(grantId, 0),
      tokenPayload(grantId),
      THIRTY_DAYS_S,
    );
  }

  /** What the library saves for a grant's refresh token. */
  function tokenPayload(grantId: string) {
    return { grantId, clientId: CLIENT_ID, accountId: ACCOUNT_ID, scope: "orca:observe" };
  }

  /**
   * Refreshes a grant's chain `count` times from its token `from`, as the library does: use the
   * token, save the next.
   */
  async function rotate(tokens: Adapter, grantId: string, count: number, from = 0): Promise<void> {
    for (let index = from + 1; index <= from + count; index += 1) {
      await tokens.consume(tokenOf(grantId, index - 1));
      await tokens.upsert(tokenOf(grantId, index), tokenPayload(grantId), THIRTY_DAYS_S);
    }
  }

  describe("once used", () => {
    it.each([OLD_TRIM_BOUNDARY - 1, OLD_TRIM_BOUNDARY, MANY_ROTATIONS])(
      "finds the first token marked used after %i rotations",
      async (rotations) => {
        const tokens = adapterFor("RefreshToken");
        await approve(GRANT);
        await rotate(tokens, GRANT, rotations);

        const first = await tokens.find(tokenOf(GRANT, 0));
        const newest = await tokens.find(tokenOf(GRANT, rotations));

        expect(first?.consumed).toEqual(expect.any(Number));
        expect(first?.grantId).toBe(GRANT);
        expect(newest?.consumed).toBeUndefined();
        expect(usedCount(database, GRANT)).toBe(rotations);
        expect(liveRows(database)).toEqual([{ consumed_at: null }]);
      },
    );

    it("gives a used token back as its grant's record, with every scope the grant holds", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      clock.advanceSeconds(ONE_MINUTE_S);
      await rotate(tokens, GRANT, 1);

      const used = await tokens.find(tokenOf(GRANT, 0));

      expect(used).toEqual({
        jti: tokenOf(GRANT, 0),
        kind: "RefreshToken",
        grantId: GRANT,
        clientId: CLIENT_ID,
        accountId: ACCOUNT_ID,
        scope: "offline_access orca:observe",
        exp: START_MS / MILLISECONDS_PER_SECOND + THIRTY_DAYS_S,
        consumed: START_MS / MILLISECONDS_PER_SECOND + ONE_MINUTE_S,
      });
    });

    it.each([
      ["OpenID scopes only", { openid: { scope: "offline_access" } }, "offline_access"],
      ["resource scopes only", { resources: { [RESOURCE]: "orca:observe " } }, "orca:observe"],
      ["no scopes", { openid: {} }, ""],
    ])("gives a used token of a grant with %s the grant's scope", async (_label, scopes, scope) => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await rotate(tokens, GRANT, 1);
      const grant = { accountId: ACCOUNT_ID, clientId: CLIENT_ID, ...scopes };
      await adapterFor("Grant").upsert(GRANT, grant, THIRTY_DAYS_S);

      const used = await tokens.find(tokenOf(GRANT, 0));

      expect(used?.scope).toBe(scope);
    });

    it("keeps only a used token's 32-byte hash, its grant and two times", async () => {
      await approve(GRANT);

      await rotate(adapterFor("RefreshToken"), GRANT, 1);
      const rows = database.prepare("SELECT * FROM consumed_refresh_token").all();

      expect(rows).toEqual([
        {
          token_key: expect.any(Uint8Array),
          grant_id: GRANT,
          expires_at: START_MS + THIRTY_DAYS_S * MILLISECONDS_PER_SECOND,
          consumed_at: START_MS / MILLISECONDS_PER_SECOND,
        },
      ]);
      expect((rows[0]?.token_key as Uint8Array | undefined)?.byteLength).toBe(32);
    });

    it("finds no used token once it has expired", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await rotate(tokens, GRANT, 1);

      clock.advanceSeconds(THIRTY_DAYS_S);

      expect(await tokens.find(tokenOf(GRANT, 0))).toBeUndefined();
    });

    it("removes a grant's used tokens with the grant, and then finds none", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await approve(OTHER_GRANT);
      await rotate(tokens, GRANT, 2);
      await rotate(tokens, OTHER_GRANT, 1);

      await adapterFor("Grant").destroy(GRANT);

      expect(await tokens.find(tokenOf(GRANT, 0))).toBeUndefined();
      expect(usedCount(database, GRANT)).toBe(0);
      expect(usedCount(database, OTHER_GRANT)).toBe(1);
    });

    it("finds no used token whose stored grant cannot be read", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await rotate(tokens, GRANT, 1);
      await adapterFor("Grant").upsert(GRANT, { clientId: CLIENT_ID }, THIRTY_DAYS_S);

      expect(await tokens.find(tokenOf(GRANT, 0))).toBeUndefined();
    });

    it("removes a used token the library destroys", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await rotate(tokens, GRANT, 2);

      await tokens.destroy(tokenOf(GRANT, 0));

      expect(await tokens.find(tokenOf(GRANT, 0))).toBeUndefined();
      expect(usedCount(database, GRANT)).toBe(1);
    });

    it("keeps a grant's used tokens when the library revokes its tokens but keeps the grant", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await rotate(tokens, GRANT, 2);

      await tokens.revokeByGrantId(GRANT);

      expect(await tokens.find(tokenOf(GRANT, 2))).toBeUndefined();
      expect((await tokens.find(tokenOf(GRANT, 0)))?.consumed).toEqual(expect.any(Number));
      expect(usedCount(database, GRANT)).toBe(2);
    });

    it("marks a token used in place when it has no grant to move with", async () => {
      const tokens = adapterFor("RefreshToken");
      await tokens.upsert("no-grant-token", { clientId: CLIENT_ID }, THIRTY_DAYS_S);
      await tokens.upsert("gone-grant-token", tokenPayload(GRANT), THIRTY_DAYS_S);

      const before = await tokens.find("no-grant-token");
      await tokens.consume("no-grant-token");
      await tokens.consume("gone-grant-token");

      expect(before?.consumed).toBeUndefined();
      expect((await tokens.find("no-grant-token"))?.consumed).toEqual(expect.any(Number));
      expect((await tokens.find("gone-grant-token"))?.consumed).toEqual(expect.any(Number));
      expect(usedCount(database, GRANT)).toBe(0);
    });
  });

  describe("two refreshes with one token at once", () => {
    it("revokes the grant when the token was used up after this refresh found it live", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await approve(OTHER_GRANT);
      await issueCodeAndAccessToken(GRANT);
      const first = await tokens.find(tokenOf(GRANT, 0));
      const second = await tokens.find(tokenOf(GRANT, 0));
      await tokens.consume(tokenOf(GRANT, 0));

      const late = tokens.consume(tokenOf(GRANT, 0));

      expect([first?.consumed, second?.consumed]).toEqual([undefined, undefined]);
      await expect(late).rejects.toBeInstanceOf(errors.InvalidGrant);
      await expect(late).rejects.toMatchObject({
        error: "invalid_grant",
        error_detail: "refresh token already used",
      });
      expect(recordsOf(GRANT)).toBe(0);
      expect(usedCount(database, GRANT)).toBe(0);
      expect(recordsOf(OTHER_GRANT)).toBe(2);
      expect(replayed).toEqual([{ grantId: GRANT, model: "RefreshToken" }]);
    });

    it("revokes for the second use even when the grant is past its ceiling", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      await tokens.consume(tokenOf(GRANT, 0));
      ceiling.isOpen = false;

      const late = tokens.consume(tokenOf(GRANT, 0));

      await expect(late).rejects.toMatchObject({ error: "invalid_grant" });
      expect(recordsOf(GRANT)).toBe(0);
      expect(ceiling.asked).toEqual([GRANT]);
    });
  });

  describe("each grant's ceiling on refreshes", () => {
    it("refuses a refresh past it with slow_down, and the token stays live", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      ceiling.isOpen = false;

      const refused = tokens.consume(tokenOf(GRANT, 0));

      await expect(refused).rejects.toBeInstanceOf(errors.SlowDown);
      await expect(refused).rejects.toMatchObject({
        error: "slow_down",
        error_description: expect.stringMatching(/refreshed too often in the last minute/),
      });
      expect(liveRows(database)).toEqual([{ consumed_at: null }]);
      expect(usedCount(database, GRANT)).toBe(0);
      expect(ceiling.asked).toEqual([GRANT]);
    });

    it("lets the same token refresh once the ceiling has room again", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      ceiling.isOpen = false;
      await expect(tokens.consume(tokenOf(GRANT, 0))).rejects.toBeInstanceOf(errors.SlowDown);

      ceiling.isOpen = true;
      await tokens.consume(tokenOf(GRANT, 0));

      expect(usedCount(database, GRANT)).toBe(1);
      expect(liveRows(database)).toEqual([]);
    });

    it("has none when the server gives none", async () => {
      const tokens = createModelAdapterFactory({ database, now: clock.now })("RefreshToken");
      await approve(GRANT);

      await rotate(tokens, GRANT, OLD_TRIM_BOUNDARY);

      expect(usedCount(database, GRANT)).toBe(OLD_TRIM_BOUNDARY);
    });
  });

  describe("a grant's bound", () => {
    it("marks the live token used once the grant has used up its bound, and says so", async () => {
      const tokens = adapterFor("RefreshToken", SMALL_GRANT_BOUND);
      await approve(GRANT);
      await rotate(tokens, GRANT, SMALL_GRANT_BOUND.perGrant - 1);
      const belowBound = await tokens.find(tokenOf(GRANT, SMALL_GRANT_BOUND.perGrant - 1));

      await rotate(tokens, GRANT, 1, SMALL_GRANT_BOUND.perGrant - 1);
      const atBound = await tokens.find(tokenOf(GRANT, SMALL_GRANT_BOUND.perGrant));

      expect(belowBound?.consumed).toBeUndefined();
      expect(atBound?.consumed).toBe(START_MS / MILLISECONDS_PER_SECOND);
      expect(atBound?.grantId).toBe(GRANT);
      expect(reached).toEqual([GRANT]);
    });

    it("refuses to use one more token past the bound, dropping none, and the token stays live", async () => {
      const tokens = adapterFor("RefreshToken", SMALL_GRANT_BOUND);
      await approve(GRANT);
      await rotate(tokens, GRANT, SMALL_GRANT_BOUND.perGrant);

      const overflow = tokens.consume(tokenOf(GRANT, SMALL_GRANT_BOUND.perGrant));

      await expect(overflow).rejects.toThrow(OAuthStorageLimitError);
      await expect(overflow).rejects.toThrow(/keeps for one \(3\)/);
      expect(liveRows(database)).toEqual([{ consumed_at: null }]);
      expect(usedCount(database, GRANT)).toBe(SMALL_GRANT_BOUND.perGrant);
      expect((await tokens.find(tokenOf(GRANT, 0)))?.consumed).toEqual(expect.any(Number));
    });

    it("is MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT when no bound is given", async () => {
      const tokens = createModelAdapterFactory({ database, now: clock.now })("RefreshToken");
      await approve(GRANT);
      addUsedTokens(database, GRANT, MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT - 1);
      const belowBound = await tokens.find(tokenOf(GRANT, 0));

      addUsedTokens(database, GRANT, 1);
      const atBound = await tokens.find(tokenOf(GRANT, 0));

      expect(belowBound?.consumed).toBeUndefined();
      expect(atBound?.consumed).toEqual(expect.any(Number));
    });
  });

  describe("the bound in all", () => {
    it("refuses a new used token past it, keeping every other grant's, and the token stays live", async () => {
      const tokens = adapterFor("RefreshToken", SMALL_TOTAL);
      await approve(GRANT);
      await approve(OTHER_GRANT);
      await approve(THIRD_GRANT);
      await rotate(tokens, GRANT, 2);
      await rotate(tokens, OTHER_GRANT, 2);

      const overflow = tokens.consume(tokenOf(THIRD_GRANT, 0));

      await expect(overflow).rejects.toThrow(/most used refresh tokens it keeps \(4\)/);
      expect((await tokens.find(tokenOf(GRANT, 0)))?.consumed).toEqual(expect.any(Number));
      expect((await tokens.find(tokenOf(OTHER_GRANT, 0)))?.consumed).toEqual(expect.any(Number));
      expect((await tokens.find(tokenOf(THIRD_GRANT, 0)))?.consumed).toBeUndefined();
      expect(usedCount(database, THIRD_GRANT)).toBe(0);
    });

    it("lets the refused token through once another grant is revoked", async () => {
      const tokens = adapterFor("RefreshToken", SMALL_TOTAL);
      await approve(GRANT);
      await approve(OTHER_GRANT);
      await approve(THIRD_GRANT);
      await rotate(tokens, GRANT, 2);
      await rotate(tokens, OTHER_GRANT, 2);
      await expect(tokens.consume(tokenOf(THIRD_GRANT, 0))).rejects.toThrow(OAuthStorageLimitError);

      await adapterFor("Grant").destroy(OTHER_GRANT);
      await tokens.consume(tokenOf(THIRD_GRANT, 0));

      expect(usedCount(database, THIRD_GRANT)).toBe(1);
      expect(usedCount(database, GRANT)).toBe(2);
    });

    it("counts an expired grant's used tokens until the sweep removes the grant", async () => {
      const tokens = adapterFor("RefreshToken", SMALL_TOTAL);
      await approve(GRANT);
      await approve(OTHER_GRANT, ONE_HOUR_S);
      await approve(THIRD_GRANT);
      await rotate(tokens, GRANT, 2);
      await rotate(tokens, OTHER_GRANT, 2);
      clock.advanceSeconds(ONE_HOUR_S);
      const beforeSweep = tokens.consume(tokenOf(THIRD_GRANT, 0));
      await expect(beforeSweep).rejects.toThrow(OAuthStorageLimitError);

      sweepOAuthRecords(database, clock.now());
      await tokens.consume(tokenOf(THIRD_GRANT, 0));

      expect(usedCount(database, GRANT)).toBe(2);
      expect(usedCount(database, OTHER_GRANT)).toBe(0);
      expect(usedCount(database, THIRD_GRANT)).toBe(1);
    });

    it("is taken as reached when the database has lost its count in all", async () => {
      const tokens = adapterFor("RefreshToken");
      await approve(GRANT);
      database.exec("DELETE FROM consumed_refresh_token_total");

      const refused = tokens.consume(tokenOf(GRANT, 0));

      await expect(refused).rejects.toThrow(/most used refresh tokens it keeps/);
      expect(liveRows(database)).toEqual([{ consumed_at: null }]);
      database.exec("INSERT INTO consumed_refresh_token_total (singleton, used) VALUES (1, 0)");
    });
  });
});
