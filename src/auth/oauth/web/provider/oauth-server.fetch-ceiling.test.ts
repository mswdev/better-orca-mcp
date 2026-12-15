import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLIENT_METADATA_HOST,
  LOCAL_CLIENT_ID,
} from "../../../../test-support/oauth/client-metadata-documents.js";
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
  LOOPBACK_PROXY,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { MAX_REMEMBERED_DOCUMENTS } from "../document-fetches.js";
import { OAUTH_PATHS } from "../oauth-urls.js";
import { CEILING_WINDOW_MS, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE } from "../request-ceiling.js";
import { MIN_DOCUMENT_CACHE_SECONDS } from "./provider-configuration.js";

/** Requests past the ceiling in the flood tests. */
const EXTRA_REQUESTS = 6;
const MILLISECONDS_PER_SECOND = 1000;
const ONE_MINUTE_MS = 60 * MILLISECONDS_PER_SECOND;
/** How long the library keeps a fetched document. */
const DOCUMENT_CACHE_MS = MIN_DOCUMENT_CACHE_SECONDS * MILLISECONDS_PER_SECOND;
/** Distinct addresses a flood's requests come from, so no one address's ceiling holds. */
const FLOOD_ADDRESSES = 256;
const servers: OAuthTestServer[] = [];
let floodAddress = 0;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/**
 * Starts a server that believes the test's forwarded addresses: the per-address sign-in ceiling
 * would otherwise refuse a flood from one address before it reached the fetch ceiling.
 */
async function start(options: OAuthTestServerOptions): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer({ ...options, trustedProxies: LOOPBACK_PROXY });
  servers.push(server);
  return server;
}

/** A server whose clock the test moves. */
async function startWithClock() {
  const clock = { time: Date.now() };
  const server = await start({ now: () => clock.time });
  return { server, clock };
}

/** The next address a flood's authorization comes from. */
function nextFloodAddress(): string {
  floodAddress = (floodAddress + 1) % FLOOD_ADDRESSES;
  return `198.51.100.${floodAddress}`;
}

/** A client id on the allowed host that no document answers; never cached. */
function unknownClientId(index: number): string {
  return `https://${CLIENT_METADATA_HOST}/oauth/flood-${index}.json`;
}

/**
 * Moves the library's clock (`Date`) on, leaving timers alone; the server's own clock, which the
 * ceiling and the remembered documents read, stays where the test put it.
 */
function moveLibraryClock(milliseconds: number): void {
  const later = Date.now() + milliseconds;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(later);
}

/** Signs the local client in, with its document fetched once. */
async function signInLocalClient(server: OAuthTestServer) {
  return await signInManually(server.origin, new OAuthBrowser(server.origin), {
    input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
  });
}

/**
 * Answers every document address on the test host with a valid document naming that address, as
 * chatgpt.com does for `/oauth/<anything>/client.json`; every other request goes to the network
 * (the server on loopback). Returns the addresses asked for.
 */
function answerEveryAddress(): string[] {
  const networkFetch = globalThis.fetch;
  const asked: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== CLIENT_METADATA_HOST) {
      return await networkFetch(input, init);
    }
    asked.push(url.href);
    return Response.json({
      client_id: url.href,
      client_name: "Any address",
      redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
      token_endpoint_auth_method: "none",
    });
  });
  return asked;
}

/** One request to the authorization, token or revocation endpoint naming a client. */
type ClientRequest = (origin: string, clientId: string) => Promise<Response>;

const authorize: ClientRequest = (origin, clientId) =>
  fetch(authorizationUrl(origin, pkcePair(), { client_id: clientId }), {
    redirect: "manual",
    headers: { "x-forwarded-for": nextFloodAddress() },
  });

const exchangeCode: ClientRequest = (origin, clientId) =>
  postForm(
    `${origin}${OAUTH_PATHS.token}`,
    {
      grant_type: "authorization_code",
      code: "fake-code",
      redirect_uri: LOCAL_REDIRECT_URI,
      code_verifier: pkcePair().verifier,
      client_id: clientId,
    },
    { "x-forwarded-for": nextFloodAddress() },
  );

const revoke: ClientRequest = (origin, clientId) =>
  postForm(
    `${origin}${OAUTH_PATHS.revocation}`,
    { token: "fake-token", client_id: clientId },
    { "x-forwarded-for": nextFloodAddress() },
  );

const PATHS: readonly [string, ClientRequest][] = [
  ["authorization", authorize],
  ["token", exchangeCode],
  ["revocation", revoke],
];

/** Sends requests naming new unknown clients, taking turns among the three endpoints. */
async function flood(server: OAuthTestServer, count: number, first = 0): Promise<void> {
  for (let index = first; index < first + count; index += 1) {
    const [, send] = PATHS[index % PATHS.length] ?? PATHS[0];
    await send(server.origin, unknownClientId(index));
  }
}

describe("the metadata-document fetch ceiling", () => {
  it.each(PATHS)("holds on the %s endpoint once the others have spent it", async (_name, send) => {
    const { server } = await startWithClock();
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);

    const response = await send(server.origin, unknownClientId(-1));

    expect(server.documents.fetched).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it("puts the global fetch under the ceiling when the server is given no fetch", async () => {
    const networkFetch = globalThis.fetch;
    const documentUrls: string[] = [];
    // Stands in for the network: document requests are answered here, never sent.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname !== CLIENT_METADATA_HOST) {
        return await networkFetch(input, init);
      }
      documentUrls.push(url.href);
      return new Response("not found", { status: 404 });
    });
    const server = await start({ realFetch: true, now: () => 0 });

    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE + EXTRA_REQUESTS);

    expect(documentUrls).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);
  });

  it("lets fetches out again in the next minute", async () => {
    const { server, clock } = await startWithClock();
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE + EXTRA_REQUESTS);

    clock.time += CEILING_WINDOW_MS;
    await flood(server, 1, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE + EXTRA_REQUESTS);

    expect(server.documents.fetched).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE + 1);
  });

  it("counts fetches, not requests: a cached document needs none", async () => {
    const { server } = await startWithClock();
    const browser = new OAuthBrowser(server.origin);
    await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });

    for (let count = 0; count < MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE; count += 1) {
      await authorize(server.origin, LOCAL_CLIENT_ID);
    }

    expect(server.documents.fetched).toEqual([LOCAL_CLIENT_ID]);
  });

  it("keeps a document for an hour, so a refresh ten minutes later needs no fetch", async () => {
    const { server } = await startWithClock();
    const { tokens } = await signInLocalClient(server);
    moveLibraryClock(DOCUMENT_CACHE_MS - ONE_MINUTE_MS);

    const refreshed = await refreshTokens(server.origin, tokens?.refresh_token ?? "");

    expect(refreshed.status).toBe(200);
    expect(server.documents.fetched).toEqual([LOCAL_CLIENT_ID]);
  });

  it("refreshes a known client from its last good document once the cache has let it go", async () => {
    const { server } = await startWithClock();
    const { tokens } = await signInLocalClient(server);
    moveLibraryClock(DOCUMENT_CACHE_MS + ONE_MINUTE_MS);
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE - 1);

    const refreshed = await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    const unknown = await authorize(server.origin, unknownClientId(-1));

    expect(refreshed.status).toBe(200);
    expect(unknown.status).toBe(400);
    expect(server.documents.fetched).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);
    expect(server.documents.fetched.filter((url) => url === LOCAL_CLIENT_ID)).toHaveLength(1);
  });

  it("keeps an approved client's last good document while a host answering any address floods it", async () => {
    const asked = answerEveryAddress();
    const clock = { time: Date.now() };
    const server = await start({ realFetch: true, now: () => clock.time });
    const approvedId = `https://${CLIENT_METADATA_HOST}/oauth/approved/client.json`;
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
      params: { client_id: approvedId },
    });
    for (
      let sent = 0;
      sent < 2 * MAX_REMEMBERED_DOCUMENTS;
      sent += MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE
    ) {
      clock.time += CEILING_WINDOW_MS;
      await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE, sent);
    }
    moveLibraryClock(DOCUMENT_CACHE_MS + ONE_MINUTE_MS);
    clock.time += CEILING_WINDOW_MS;
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE, 2 * MAX_REMEMBERED_DOCUMENTS);

    const refreshed = await refreshTokens(server.origin, tokens?.refresh_token ?? "", approvedId);

    expect(refreshed.status).toBe(200);
    expect(asked.filter((url) => url === approvedId)).toHaveLength(1);
  });

  it("keeps a client whose document is cached working while the ceiling is full", async () => {
    const { server } = await startWithClock();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE + EXTRA_REQUESTS);

    const refreshed = await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    const fresh = (await refreshed.clone().json()) as { access_token?: string };
    const again = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    const revoked = await revoke(server.origin, LOCAL_CLIENT_ID);

    expect(refreshed.status).toBe(200);
    expect((await listTools(server.mcpUrl, fresh.access_token)).status).toBe(200);
    expect(again.tokens?.access_token).toBeDefined();
    expect(revoked.status).toBe(200);
    expect(server.documents.fetched).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);
  });

  it("shows a person whose client is new the unknown-client page while the ceiling is full", async () => {
    const { server } = await startWithClock();
    await flood(server, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);

    const response = await authorize(server.origin, LOCAL_CLIENT_ID);
    const page = await response.text();

    expect(response.status).toBe(400);
    expect(page).toContain("<h1>Unknown client</h1>");
    expect(page).toContain("its metadata document could not be used");
  });
});
