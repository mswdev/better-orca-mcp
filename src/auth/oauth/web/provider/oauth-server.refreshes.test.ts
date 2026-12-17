import type { Adapter, AdapterFactory, AdapterPayload } from "oidc-provider";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OAuthBrowser } from "../../../../test-support/oauth/oauth-browser.js";
import {
  listTools,
  refreshTokens,
  signInManually,
} from "../../../../test-support/oauth/oauth-requests.js";
import {
  FAKE_OPERATOR_PASSWORD,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import {
  countConsumedRefreshTokens,
  openMemoryOAuthDatabase,
} from "../../../../test-support/oauth-storage.js";
import { listGrants } from "../../grant-records.js";
import { CEILING_WINDOW_MS, MAX_REFRESHES_PER_GRANT_PER_MINUTE } from "../request-ceiling.js";
import { createOAuthStorageAdapter } from "./oauth-server.js";

/**
 * Refreshes through the real library: two refreshes with one refresh token at once, forced into
 * the order in which both find the token live before either uses it up, and each grant's ceiling
 * on refreshes.
 */

const START_MS = 1_800_000_000_000;
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
const GRANT = "grant-a";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const REPLAY_REVOKED = "OAuth grant revoked: two refreshes used one refresh token at once";
const servers: OAuthTestServer[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** Starts a server that is closed after the test, its clock reading `Date` at each call. */
async function start(options: OAuthTestServerOptions = {}): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer({ now: () => Date.now(), ...options });
  servers.push(server);
  return server;
}

/** Signs in by hand at the observe tier, and returns the tokens. */
async function observeTokens(server: OAuthTestServer) {
  const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
    input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
  });
  return tokens;
}

/** A promise with its resolver. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** When the second use of the raced token runs: before the first refresh saves its tokens, or after. */
type SecondUse = "before the first refresh saves" | "after the first refresh saves";

/**
 * Holds two refreshes of one refresh token so that both find it live before either uses it up,
 * then lets the second use run at a chosen point of the first refresh. Every other call passes
 * straight to the store.
 */
class RefreshRace {
  private readonly bothFound = deferred();
  private readonly secondUseSettled = deferred();
  private readonly firstRefreshSaved = deferred();
  private token: string | undefined;
  private finds = 0;
  private uses = 0;

  constructor(private readonly secondUse: SecondUse) {}

  /** Starts holding refreshes of this token. */
  arm(token: string): void {
    this.token = token;
  }

  /** Wraps the store's factory: refresh and access tokens pass through the race. */
  readonly wrap = (factory: AdapterFactory): AdapterFactory => {
    return (name) => {
      const adapter = factory(name);
      if (name === "RefreshToken") {
        return this.refreshTokens(adapter);
      }
      return name === "AccessToken" ? this.accessTokens(adapter) : adapter;
    };
  };

  /** Refresh tokens: finds are counted, the second use waits its turn, saves may wait for it. */
  private refreshTokens(adapter: Adapter): Adapter {
    return passingThrough(adapter, {
      find: async (id) => {
        const found = await adapter.find(id);
        this.countFind(id);
        return found;
      },
      consume: (id) => this.use(id, () => adapter.consume(id)),
      upsert: async (id, payload, expiresIn) => {
        await this.beforeFirstRefreshSaves();
        await adapter.upsert(id, payload, expiresIn);
      },
    });
  }

  /** Access tokens: the first refresh's is the last thing it saves. */
  private accessTokens(adapter: Adapter): Adapter {
    return passingThrough(adapter, {
      upsert: async (id, payload, expiresIn) => {
        await adapter.upsert(id, payload, expiresIn);
        if (this.uses > 0) {
          this.firstRefreshSaved.resolve();
        }
      },
    });
  }

  /** Counts a find of the raced token; the second lets both uses go on. */
  private countFind(id: string): void {
    if (id !== this.token) {
      return;
    }
    this.finds += 1;
    if (this.finds === 2) {
      this.bothFound.resolve();
    }
  }

  /** Uses a token up: the raced token only once both refreshes found it, the second in its turn. */
  private async use(id: string, consume: () => Promise<void>): Promise<void> {
    if (id !== this.token) {
      return await consume();
    }
    await this.bothFound.promise;
    this.uses += 1;
    if (this.uses === 1) {
      return await consume();
    }
    if (this.secondUse === "after the first refresh saves") {
      await this.firstRefreshSaved.promise;
    }
    try {
      await consume();
    } finally {
      this.secondUseSettled.resolve();
    }
  }

  /** Holds the first refresh's saves until the second use has settled, in that order. */
  private async beforeFirstRefreshSaves(): Promise<void> {
    if (this.uses > 0 && this.secondUse === "before the first refresh saves") {
      await this.secondUseSettled.promise;
    }
  }
}

/** An adapter whose methods are the given ones, and the store's for the rest. */
function passingThrough(adapter: Adapter, methods: Partial<Adapter>): Adapter {
  return {
    upsert: (id, payload, expiresIn) => adapter.upsert(id, payload, expiresIn),
    find: (id) => adapter.find(id),
    findByUid: (uid) => adapter.findByUid(uid),
    findByUserCode: (userCode) => adapter.findByUserCode(userCode),
    consume: (id) => adapter.consume(id),
    destroy: (id) => adapter.destroy(id),
    revokeByGrantId: (grantId) => adapter.revokeByGrantId(grantId),
    ...methods,
  };
}

/** A token response as the test reads it. */
interface Tokens {
  readonly access_token?: string;
  readonly refresh_token?: string;
  readonly error?: string;
}

/** How many refresh tokens are stored live, whatever their grant. */
function liveRefreshTokenRows(server: OAuthTestServer): number {
  const row = server.database
    .prepare("SELECT COUNT(*) AS count FROM oauth_record WHERE model = 'RefreshToken'")
    .get() as { count: number };
  return row.count;
}

describe("two refreshes with one refresh token at once", () => {
  // Saved after the revocation, the first refresh's refresh token stays stored, for no grant;
  // saved before it, the revocation removes it.
  it.each<[SecondUse, number]>([
    ["before the first refresh saves", 1],
    ["after the first refresh saves", 0],
  ])(
    "revokes the grant when both found the token live and the second used it %s",
    async (secondUse, storedForNoGrant) => {
      const race = new RefreshRace(secondUse);
      const server = await start({ wrapAdapter: race.wrap });
      const tokens = await observeTokens(server);
      race.arm(tokens?.refresh_token ?? "");

      const responses = await Promise.all([
        refreshTokens(server.origin, tokens?.refresh_token ?? ""),
        refreshTokens(server.origin, tokens?.refresh_token ?? ""),
      ]);
      const bodies = (await Promise.all(responses.map((response) => response.json()))) as Tokens[];
      const issued = bodies.filter((body) => body.access_token !== undefined);

      expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
      expect(bodies.map((body) => body.error).filter(Boolean)).toEqual(["invalid_grant"]);
      expect(issued).toHaveLength(1);
      expect(listGrants(server.database, Date.now())).toEqual([]);
      expect((await listTools(server.mcpUrl, issued[0]?.access_token)).status).toBe(401);
      const refreshAfter = await refreshTokens(server.origin, issued[0]?.refresh_token ?? "");
      expect(((await refreshAfter.json()) as Tokens).error).toBe("invalid_grant");
      expect(countConsumedRefreshTokens(server.database)).toBe(0);
      expect(liveRefreshTokenRows(server)).toBe(storedForNoGrant);
      expect(server.logLines.map((line) => line.msg)).not.toContain("OAuth server error");
    },
  );
});

describe("each grant's ceiling on refreshes", () => {
  it("answers slow_down past it, keeps the grant, and lets the same token refresh a minute later", async () => {
    const server = await start();
    const tokens = await observeTokens(server);
    vi.useFakeTimers({ toFake: ["Date"] });
    let newest = tokens?.refresh_token ?? "";
    for (let index = 0; index < MAX_REFRESHES_PER_GRANT_PER_MINUTE; index += 1) {
      const response = await refreshTokens(server.origin, newest);
      newest = ((await response.json()) as Tokens).refresh_token ?? "";
    }

    const refused = await refreshTokens(server.origin, newest);
    const refusedBody = (await refused.json()) as Tokens;
    vi.setSystemTime(Date.now() + CEILING_WINDOW_MS);
    const later = await refreshTokens(server.origin, newest);

    expect(refused.status).toBe(400);
    expect(refusedBody.error).toBe("slow_down");
    expect(later.status).toBe(200);
    expect(listGrants(server.database, Date.now())).toHaveLength(1);
    expect(server.logLines).toContainEqual(
      expect.objectContaining({ msg: "OAuth request refused", error: "slow_down" }),
    );
  });
});

describe("createOAuthStorageAdapter", () => {
  /** The server's storage adapter on an in-memory database, logging into an array. */
  function storage() {
    const database = openMemoryOAuthDatabase();
    const lines: Array<Record<string, unknown>> = [];
    const logger = pino(
      { level: "info" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const factory = createOAuthStorageAdapter({ database, now: () => START_MS, logger });
    return { database, lines, factory };
  }

  /** Saves a grant and its first refresh token, as approval and the code exchange do. */
  async function approve(factory: AdapterFactory): Promise<Adapter> {
    const grant = { accountId: "operator", clientId: CLIENT_ID, openid: { scope: "" } };
    await factory("Grant").upsert(GRANT, grant, THIRTY_DAYS_S);
    const tokens = factory("RefreshToken");
    const payload: AdapterPayload = { grantId: GRANT, clientId: CLIENT_ID, accountId: "operator" };
    await tokens.upsert("token-0", payload, THIRTY_DAYS_S);
    return tokens;
  }

  it("logs a grant revoked because two refreshes used one refresh token at once", async () => {
    const { database, lines, factory } = storage();
    const tokens = await approve(factory);
    await tokens.find("token-0");
    await tokens.find("token-0");
    await tokens.consume("token-0");

    await expect(tokens.consume("token-0")).rejects.toMatchObject({ error: "invalid_grant" });

    expect(lines).toContainEqual(expect.objectContaining({ grantId: GRANT, msg: REPLAY_REVOKED }));
    database.close();
  });

  it("holds each grant to its ceiling on refreshes", async () => {
    const { database, factory } = storage();
    const tokens = await approve(factory);
    const payload: AdapterPayload = { grantId: GRANT, clientId: CLIENT_ID, accountId: "operator" };
    for (let index = 0; index < MAX_REFRESHES_PER_GRANT_PER_MINUTE; index += 1) {
      await tokens.consume(`token-${index}`);
      await tokens.upsert(`token-${index + 1}`, payload, THIRTY_DAYS_S);
    }

    const refused = tokens.consume(`token-${MAX_REFRESHES_PER_GRANT_PER_MINUTE}`);

    await expect(refused).rejects.toMatchObject({ error: "slow_down" });
    database.close();
  });
});
