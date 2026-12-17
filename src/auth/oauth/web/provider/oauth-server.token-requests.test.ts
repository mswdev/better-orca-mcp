import type { Adapter, AdapterFactory, AdapterPayload } from "oidc-provider";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_CLIENT_ID } from "../../../../test-support/oauth/client-metadata-documents.js";
import { OAuthBrowser } from "../../../../test-support/oauth/oauth-browser.js";
import {
  authorizationUrl,
  LOCAL_REDIRECT_URI,
  listTools,
  pkcePair,
  postForm,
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
 * Token requests through the real library: two refreshes with one refresh token at once, and two
 * exchanges of one authorization code at once, each forced into the order in which both find it
 * unused before either uses it; a code exchanged one request at a time; and each grant's ceiling
 * on refreshes.
 */

const START_MS = 1_800_000_000_000;
const ONE_MINUTE_S = 60;
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
const GRANT = "grant-a";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const REPLAY_REVOKED = "OAuth grant revoked: two requests used one code or token at once";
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

/** A code from a sign-in at the observe tier, not yet exchanged, and its PKCE verifier. */
interface IssuedCode {
  readonly code: string;
  readonly verifier: string;
}

/** Signs in by hand at the observe tier up to the callback, and returns the code unexchanged. */
async function observeCode(server: OAuthTestServer): Promise<IssuedCode> {
  const pkce = pkcePair();
  const browser = new OAuthBrowser(server.origin);
  const input = { password: FAKE_OPERATOR_PASSWORD, tier: "observe" };
  const result = await browser.drive(authorizationUrl(server.origin, pkce), input);
  return { code: result.callback?.searchParams.get("code") ?? "", verifier: pkce.verifier };
}

/** Exchanges a code at the token endpoint, as the local client does. */
async function exchangeCode(server: OAuthTestServer, issued: IssuedCode): Promise<Response> {
  return await postForm(`${server.origin}/oauth/token`, {
    grant_type: "authorization_code",
    code: issued.code,
    code_verifier: issued.verifier,
    redirect_uri: LOCAL_REDIRECT_URI,
    client_id: LOCAL_CLIENT_ID,
  });
}

/** A promise with its resolver. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** When the second use of the raced code or token runs: before the first request saves its tokens, or after. */
type SecondUse = "before the first request saves" | "after the first request saves";

/**
 * What a race is run on: the model of the code or token two requests use, and the models of the
 * first and the last record a request saves after using it. A refresh saves its refresh token,
 * then its access token (`lib/actions/grants/refresh_token.js` 170, 174 at 9.16.1); a code
 * exchange its access token, then its refresh token (`lib/helpers/grant_common.js` 105, 131).
 */
interface RaceShape {
  readonly raced: "RefreshToken" | "AuthorizationCode";
  readonly firstSave: "RefreshToken" | "AccessToken";
  readonly lastSave: "RefreshToken" | "AccessToken";
}

/** Two refreshes with one refresh token. */
const REFRESH: RaceShape = {
  raced: "RefreshToken",
  firstSave: "RefreshToken",
  lastSave: "AccessToken",
};

/** Two exchanges of one authorization code. */
const CODE_EXCHANGE: RaceShape = {
  raced: "AuthorizationCode",
  firstSave: "AccessToken",
  lastSave: "RefreshToken",
};

/**
 * Holds two requests that use one code or token so that both find it unused before either uses
 * it, then lets the second use run at a chosen point of the first request. Every other call
 * passes straight to the store.
 */
class UseRace {
  private readonly bothFound = deferred();
  private readonly secondUseSettled = deferred();
  private readonly firstRequestSaved = deferred();
  private value: string | undefined;
  private finds = 0;
  private uses = 0;

  constructor(
    private readonly shape: RaceShape,
    private readonly secondUse: SecondUse,
  ) {}

  /** Starts holding requests that use this code or token. */
  arm(value: string): void {
    this.value = value;
  }

  /** Wraps the store's factory: the raced model and the saved ones pass through the race. */
  readonly wrap = (factory: AdapterFactory): AdapterFactory => {
    return (name) => {
      const adapter = factory(name);
      const raced = name === this.shape.raced ? this.racedMethods(adapter) : {};
      const saving = this.isSaved(name) ? { upsert: this.saving(name, adapter) } : {};
      return passingThrough(adapter, { ...raced, ...saving });
    };
  };

  /** The raced model: finds are counted, and the second use waits its turn. */
  private racedMethods(adapter: Adapter): Partial<Adapter> {
    return {
      find: async (id) => {
        const found = await adapter.find(id);
        this.countFind(id);
        return found;
      },
      consume: (id) => this.use(id, () => adapter.consume(id)),
    };
  }

  /** True for a model a request saves after the use. */
  private isSaved(name: string): boolean {
    return name === this.shape.firstSave || name === this.shape.lastSave;
  }

  /** A save that may wait for the second use, or tells that the first request has saved. */
  private saving(name: string, adapter: Adapter): Adapter["upsert"] {
    return async (id, payload, expiresIn) => {
      if (name === this.shape.firstSave) {
        await this.beforeFirstRequestSaves();
      }
      await adapter.upsert(id, payload, expiresIn);
      if (name === this.shape.lastSave && this.uses > 0) {
        this.firstRequestSaved.resolve();
      }
    };
  }

  /** Counts a find of the raced value; the second lets both uses go on. */
  private countFind(id: string): void {
    if (id !== this.value) {
      return;
    }
    this.finds += 1;
    if (this.finds === 2) {
      this.bothFound.resolve();
    }
  }

  /** Uses the raced value only once both requests found it, the second in its turn. */
  private async use(id: string, consume: () => Promise<void>): Promise<void> {
    if (id !== this.value) {
      return await consume();
    }
    await this.bothFound.promise;
    this.uses += 1;
    if (this.uses === 1) {
      return await consume();
    }
    if (this.secondUse === "after the first request saves") {
      await this.firstRequestSaved.promise;
    }
    try {
      await consume();
    } finally {
      this.secondUseSettled.resolve();
    }
  }

  /** Holds the first request's saves until the second use has settled, in that order. */
  private async beforeFirstRequestSaves(): Promise<void> {
    if (this.uses > 0 && this.secondUse === "before the first request saves") {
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
    ["before the first request saves", 1],
    ["after the first request saves", 0],
  ])(
    "revokes the grant when both found the token live and the second used it %s",
    async (secondUse, storedForNoGrant) => {
      const race = new UseRace(REFRESH, secondUse);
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

describe("two exchanges of one authorization code at once", () => {
  // Saved after the revocation, the first exchange's tokens stay stored, for no grant; saved
  // before it, the revocation removes them.
  it.each<[SecondUse, number]>([
    ["before the first request saves", 1],
    ["after the first request saves", 0],
  ])(
    "revokes the grant when both found the code unused and the second used it %s",
    async (secondUse, storedForNoGrant) => {
      const race = new UseRace(CODE_EXCHANGE, secondUse);
      const server = await start({ wrapAdapter: race.wrap });
      const issued = await observeCode(server);
      race.arm(issued.code);

      const responses = await Promise.all([
        exchangeCode(server, issued),
        exchangeCode(server, issued),
      ]);
      const bodies = (await Promise.all(responses.map((response) => response.json()))) as Tokens[];
      const tokens = bodies.filter((body) => body.access_token !== undefined);

      expect(responses.map((response) => response.status).sort()).toEqual([200, 400]);
      expect(bodies.map((body) => body.error).filter(Boolean)).toEqual(["invalid_grant"]);
      expect(tokens).toHaveLength(1);
      expect(listGrants(server.database, Date.now())).toEqual([]);
      expect((await listTools(server.mcpUrl, tokens[0]?.access_token)).status).toBe(401);
      const refreshAfter = await refreshTokens(server.origin, tokens[0]?.refresh_token ?? "");
      expect(((await refreshAfter.json()) as Tokens).error).toBe("invalid_grant");
      expect(liveRefreshTokenRows(server)).toBe(storedForNoGrant);
      expect(server.logLines.map((line) => line.msg)).not.toContain("OAuth server error");
    },
  );
});

describe("an authorization code exchanged one request at a time", () => {
  it("issues tokens that work once, and keeps the grant", async () => {
    const server = await start();
    const issued = await observeCode(server);

    const response = await exchangeCode(server, issued);
    const body = (await response.json()) as Tokens;

    expect(response.status).toBe(200);
    expect((await listTools(server.mcpUrl, body.access_token)).status).toBe(200);
    expect(listGrants(server.database, Date.now())).toHaveLength(1);
  });

  it("revokes the grant, with the tokens the first exchange got, when the code comes back", async () => {
    const server = await start();
    const issued = await observeCode(server);
    const first = (await (await exchangeCode(server, issued)).json()) as Tokens;

    const second = await exchangeCode(server, issued);

    expect(second.status).toBe(400);
    expect(((await second.json()) as Tokens).error).toBe("invalid_grant");
    expect(listGrants(server.database, Date.now())).toEqual([]);
    expect((await listTools(server.mcpUrl, first.access_token)).status).toBe(401);
    const refreshAfter = await refreshTokens(server.origin, first.refresh_token ?? "");
    expect(((await refreshAfter.json()) as Tokens).error).toBe("invalid_grant");
  });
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

    expect(lines).toContainEqual(
      expect.objectContaining({ grantId: GRANT, model: "RefreshToken", msg: REPLAY_REVOKED }),
    );
    database.close();
  });

  it("logs a grant revoked because two exchanges used one authorization code at once", async () => {
    const { database, lines, factory } = storage();
    await approve(factory);
    const codes = factory("AuthorizationCode");
    const payload: AdapterPayload = { grantId: GRANT, clientId: CLIENT_ID, accountId: "operator" };
    await codes.upsert("code-0", payload, ONE_MINUTE_S);
    await codes.consume("code-0");

    await expect(codes.consume("code-0")).rejects.toMatchObject({ error: "invalid_grant" });

    expect(lines).toContainEqual(
      expect.objectContaining({ grantId: GRANT, model: "AuthorizationCode", msg: REPLAY_REVOKED }),
    );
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
