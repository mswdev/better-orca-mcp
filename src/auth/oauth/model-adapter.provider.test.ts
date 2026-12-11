import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import Provider from "oidc-provider";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  databaseFiles,
  findValuesInFiles,
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../../test-support/oauth-storage.js";
import { findLiveAccessToken } from "./access-token-lookup.js";
import { listGrants, revokeGrant } from "./grant-records.js";
import { createModelAdapterFactory } from "./model-adapter.js";
import { loadOrCreateOAuthKeys, type OAuthKeys } from "./oauth-keys.js";
import { sweepOAuthRecords } from "./record-sweep.js";

/**
 * The adapter driven by oidc-provider 9.16.1's own model classes, as the provider uses them in
 * a flow, and the database files searched for every credential the provider issued.
 */

const ISSUER = "https://orca.example.com";
const RESOURCE = `${ISSUER}/mcp`;
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const REDIRECT_URI = "https://client.example.com/oauth/callback";
const ACCOUNT_ID = "operator";
const SCOPE = "orca:full-confirm";
/** A value that is not secret and must be found in the files, proving the search can succeed. */
const POSITIVE_CONTROL = "positive-control-state-value";
const SECONDS_PER_MINUTE = 60;
const TTL_S = {
  AccessToken: 60 * SECONDS_PER_MINUTE,
  AuthorizationCode: SECONDS_PER_MINUTE,
  Grant: 24 * 60 * SECONDS_PER_MINUTE,
  Interaction: 10 * SECONDS_PER_MINUTE,
  RefreshToken: 24 * 60 * SECONDS_PER_MINUTE,
  Session: 10 * SECONDS_PER_MINUTE,
};
const REPLAY_WINDOW_S = 5 * SECONDS_PER_MINUTE;
const MILLISECONDS_PER_SECOND = 1000;

/** Builds a provider on the adapter, with the stored keys and one client. */
function createProvider(store: TemporaryOAuthStore, keys: OAuthKeys): Provider {
  return new Provider(ISSUER, {
    adapter: createModelAdapterFactory({ database: store.database }),
    jwks: keys.jwks,
    cookies: { keys: [...keys.cookieKeys] },
    clients: [
      {
        client_id: CLIENT_ID,
        token_endpoint_auth_method: "none",
        redirect_uris: [REDIRECT_URI],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      },
    ],
    features: { devInteractions: { enabled: false } },
    ttl: TTL_S,
  });
}

/** What every token of the flow shares. */
interface TokenBasics {
  accountId: string;
  client: InstanceType<Provider["Client"]>;
  grantId: string;
  sessionUid: string;
  expiresWithSession: boolean;
}

/** Every credential the flow issues, labelled for the file search. */
interface IssuedCredentials {
  sessionCookie: string;
  interactionUid: string;
  authorizationCode: string;
  accessToken: string;
  refreshToken: string;
}

describe("the model adapter under oidc-provider's models", () => {
  let store: TemporaryOAuthStore;
  let keys: OAuthKeys;
  let provider: Provider;
  let issued: IssuedCredentials;
  let grantId: string;
  let sessionUid: string;

  /** Every secret the store must never hold: issued credentials and the server's own keys. */
  function secrets(): Record<string, string> {
    const signingKey = keys.jwks.keys[0] as { d: string };
    return { ...issued, cookieKey: keys.cookieKeys[0] ?? "", signingKey: signingKey.d };
  }

  beforeAll(async () => {
    store = openTemporaryOAuthStore();
    keys = await loadOrCreateOAuthKeys(join(store.directory, "keys.json"));
    provider = createProvider(store, keys);
    const client = await provider.Client.find(CLIENT_ID);
    if (client === undefined) {
      throw new Error("the static client is missing");
    }
    const session = new provider.Session();
    session.accountId = ACCOUNT_ID;
    session.loginTs = epochSeconds();
    const sessionCookie = await session.save(TTL_S.Session);
    sessionUid = session.uid;
    const grant = new provider.Grant({ accountId: ACCOUNT_ID, clientId: CLIENT_ID });
    grant.addResourceScope(RESOURCE, SCOPE);
    grantId = await grant.save();
    const interactionUid = await saveInteraction(session);
    const tokens = await saveTokens({
      accountId: ACCOUNT_ID,
      client,
      grantId,
      sessionUid,
      expiresWithSession: false,
    });
    issued = { sessionCookie, interactionUid, ...tokens };
  });

  /** Saves a code, an access token and a refresh token of the grant, as the endpoints do. */
  async function saveTokens(basics: TokenBasics) {
    const authorizationCode = await new provider.AuthorizationCode({
      ...basics,
      redirectUri: REDIRECT_URI,
      scope: SCOPE,
      resource: RESOURCE,
      codeChallenge: randomBytes(32).toString("base64url"),
      codeChallengeMethod: "S256",
      gty: "authorization_code",
    }).save();
    const accessToken = await saveAccessToken(basics);
    const refreshToken = await new provider.RefreshToken({
      ...basics,
      scope: SCOPE,
      resource: RESOURCE,
      gty: "authorization_code",
      iiat: epochSeconds(),
    }).save();
    return { authorizationCode, accessToken, refreshToken };
  }

  afterAll(() => {
    store.remove();
  });

  /** Saves an interaction the way the provider does when it sends the browser to the page. */
  async function saveInteraction(session: InstanceType<Provider["Session"]>): Promise<string> {
    const uid = randomBytes(16).toString("base64url");
    // The provider builds interactions as `new Interaction(uid, payload)`
    // (`lib/models/interaction.js`); the published types declare no constructor arguments.
    const InteractionModel = provider.Interaction as unknown as new (
      uid: string,
      payload: object,
    ) => InstanceType<Provider["Interaction"]>;
    const interaction = new InteractionModel(uid, {
      returnTo: `${ISSUER}/oauth/authorize/${uid}`,
      session,
      params: { client_id: CLIENT_ID, state: POSITIVE_CONTROL, resource: RESOURCE },
      prompt: { name: "consent", reasons: ["op_scopes_missing"], details: {} },
    });
    await interaction.save(TTL_S.Interaction);
    return uid;
  }

  /** Saves an opaque access token for the resource, as the token endpoint does. */
  async function saveAccessToken(common: TokenBasics): Promise<string> {
    const token = new provider.AccessToken({ ...common, scope: SCOPE, gty: "authorization_code" });
    token.resourceServer = new provider.ResourceServer(RESOURCE, {
      scope: SCOPE,
      accessTokenFormat: "opaque",
    });
    return token.save();
  }

  it("gives every model back as the provider saved it", async () => {
    const interaction = await provider.Interaction.find(issued.interactionUid);
    const session = await provider.Session.find(issued.sessionCookie);
    const byUid = await provider.Session.findByUid(sessionUid);
    const grant = await provider.Grant.find(grantId);
    const code = await provider.AuthorizationCode.find(issued.authorizationCode);
    const accessToken = await provider.AccessToken.find(issued.accessToken);

    expect(interaction?.returnTo).toBe(`${ISSUER}/oauth/authorize/${issued.interactionUid}`);
    expect(interaction?.session).toEqual({ accountId: ACCOUNT_ID, uid: sessionUid });
    expect([session?.accountId, byUid?.accountId]).toEqual([ACCOUNT_ID, ACCOUNT_ID]);
    expect(grant?.getResourceScopeEncountered(RESOURCE).trim()).toBe(SCOPE);
    expect(code?.grantId).toBe(grantId);
    expect([accessToken?.aud, accessToken?.scope]).toEqual([RESOURCE, SCOPE]);
  });

  it("finds a provider-issued access token by its value alone", () => {
    const token = findLiveAccessToken(store.database, issued.accessToken, Date.now());

    expect(token).toMatchObject({
      clientId: CLIENT_ID,
      grantId,
      scopes: [SCOPE],
      audiences: [RESOURCE],
    });
  });

  it("lists the provider's grant with its scope and its live tokens", () => {
    const [grant] = listGrants(store.database, Date.now());

    expect(grant).toMatchObject({
      grantId,
      clientId: CLIENT_ID,
      resourceScopes: { [RESOURCE]: [SCOPE] },
      liveTokenCount: 2,
    });
  });

  it("marks a used refresh token as consumed", async () => {
    const refreshToken = await provider.RefreshToken.find(issued.refreshToken);
    await refreshToken?.consume();

    const used = await provider.RefreshToken.find(issued.refreshToken);

    expect(used?.consumed).toEqual(expect.any(Number));
  });

  it("refuses to record a DPoP proof or client assertion, since neither is offered", async () => {
    const expiry = epochSeconds() + REPLAY_WINDOW_S;

    const recording = provider.ReplayDetection.unique(CLIENT_ID, "proof-id", expiry);

    await expect(recording).rejects.toThrow(
      "The OAuth store does not keep ReplayDetection records",
    );
  });

  it("keeps a dynamically registered client", async () => {
    await provider.Client.adapter.upsert("registered", {
      client_id: "registered",
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });

    const client = await provider.Client.find("registered");

    expect(client?.redirectUris).toEqual([REDIRECT_URI]);
  });

  it("writes no credential or key to the database, its log or its shared memory", () => {
    const files = databaseFiles(store.databasePath);

    expect(files.map((path) => path.slice(store.databasePath.length))).toEqual([
      "",
      "-wal",
      "-shm",
    ]);
    expect(statSync(`${store.databasePath}-wal`).size).toBeGreaterThan(0);
    expect(findValuesInFiles(files, { positiveControl: POSITIVE_CONTROL })).toEqual([
      "positiveControl",
    ]);
    expect(findValuesInFiles(files, secrets())).toEqual([]);
  });

  it("still writes none after revocation, the sweep and closing", async () => {
    await provider.Session.adapter.destroy(issued.sessionCookie);
    revokeGrant(store.database, grantId, Date.now());
    sweepOAuthRecords(store.database, Date.now() + TTL_S.Grant * MILLISECONDS_PER_SECOND);
    const whileOpen = findValuesInFiles(databaseFiles(store.databasePath), secrets());
    const grantsLeft = listGrants(store.database, Date.now());
    store.database.close();

    const afterClose = findValuesInFiles(databaseFiles(store.databasePath), secrets());

    expect(grantsLeft).toEqual([]);
    expect(whileOpen).toEqual([]);
    expect(afterClose).toEqual([]);
  });
});

/** The current time in whole seconds, as oidc-provider counts it. */
function epochSeconds(): number {
  return Math.floor(Date.now() / MILLISECONDS_PER_SECOND);
}
