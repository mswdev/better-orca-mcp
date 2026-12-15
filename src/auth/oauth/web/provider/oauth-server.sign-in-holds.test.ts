import type Provider from "oidc-provider";
import { afterEach, describe, expect, it } from "vitest";
import {
  CLIENT_METADATA_HOST,
  HOSTED_CLIENT_ID,
  LOCAL_CLIENT_ID,
} from "../../../../test-support/oauth/client-metadata-documents.js";
import { FakeResponse, fakeRequest } from "../../../../test-support/oauth/fake-http.js";
import {
  authorizationUrl,
  LOCAL_REDIRECT_URI,
  pkcePair,
  postForm,
} from "../../../../test-support/oauth/oauth-requests.js";
import {
  LOOPBACK_PROXY,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { OAUTH_PATHS } from "../oauth-urls.js";
import { RedirectAllowList } from "../redirect-allow-list.js";
import {
  CEILING_WINDOW_MS,
  MAX_COUNTED_SOURCES,
  MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE,
  MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
  MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
  MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
  SourceCeiling,
} from "../request-ceiling.js";
import { createAuthorizationHandler } from "./authorization-request.js";

/**
 * What a stranger needs to keep new sign-ins refused, one test per way, each at the handlers of a
 * running server: how many addresses, how many requests a minute from each, and who is refused
 * and who is not. The clock stands still, so every request falls in one window.
 */

/** Addresses it takes to fill a server-wide ceiling at its per-source ceiling. */
const SOURCES_TO_FILL_SIGN_INS = Math.ceil(
  MAX_NEW_AUTHORIZATIONS_PER_MINUTE / MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
);
const SOURCES_TO_FILL_FETCHES = Math.ceil(
  MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE / MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
);
const SOURCES_TO_FILL_REGISTRATIONS = Math.ceil(
  MAX_NEW_REGISTRATIONS_PER_MINUTE / MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
);
/** How long the operator waits between retries while sign-ins are refused. */
const RETRY_INTERVAL_MS = 10_000;
/** The operator's own address, which the stranger does not share. */
const OPERATOR = "192.0.2.20";
/** The callback of the hosted test client, on the default allow-list. */
const HOSTED_REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";
const HTTP_CREATED = 201;
const HTTP_SEE_OTHER = 303;
const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;

const servers: OAuthTestServer[] = [];
let documentIndex = 0;

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** A server that believes the test's forwarded addresses, on a clock that stands still. */
async function start(options: OAuthTestServerOptions = {}): Promise<OAuthTestServer> {
  const time = Date.now();
  const server = await startOAuthTestServer({
    trustedProxies: LOOPBACK_PROXY,
    now: () => time,
    ...options,
  });
  servers.push(server);
  return server;
}

/** The stranger's address number `index`. */
function strangerAddress(index: number): string {
  return `198.51.100.${index + 1}`;
}

/** A new document address on the allowed host that no document answers; never cached. */
function unknownDocumentId(): string {
  documentIndex += 1;
  return `https://${CLIENT_METADATA_HOST}/oauth/unknown-${documentIndex}.json`;
}

/** Opens an authorization for a client that returns to the local callback; returns the status. */
async function authorize(
  server: OAuthTestServer,
  clientId: string,
  address: string,
): Promise<number> {
  const params = { client_id: clientId, redirect_uri: LOCAL_REDIRECT_URI };
  return (await openAuthorization(server, params, address)).status;
}

/** Opens an authorization for the hosted client, whose document is not yet fetched. */
async function authorizeHostedClient(server: OAuthTestServer, address: string): Promise<number> {
  const params = { client_id: HOSTED_CLIENT_ID, redirect_uri: HOSTED_REDIRECT_URI };
  return (await openAuthorization(server, params, address)).status;
}

/** Opens an authorization with these parameters, from an address, following no redirect. */
async function openAuthorization(
  server: OAuthTestServer,
  params: Record<string, string>,
  address: string,
): Promise<Response> {
  return await fetch(authorizationUrl(server.origin, pkcePair(), params), {
    redirect: "manual",
    headers: { "x-forwarded-for": address },
  });
}

/** Exchanges a made-up code at the token endpoint naming a client; returns the status. */
async function exchangeCode(
  server: OAuthTestServer,
  clientId: string,
  address: string,
): Promise<number> {
  const fields = {
    grant_type: "authorization_code",
    code: "fake-code",
    redirect_uri: LOCAL_REDIRECT_URI,
    code_verifier: pkcePair().verifier,
    client_id: clientId,
  };
  const headers = { "x-forwarded-for": address };
  return (await postForm(`${server.origin}${OAUTH_PATHS.token}`, fields, headers)).status;
}

/** Revokes a made-up token naming a client; returns the status. */
async function revoke(server: OAuthTestServer, clientId: string, address: string): Promise<number> {
  const fields = { token: "fake-token", client_id: clientId };
  const headers = { "x-forwarded-for": address };
  return (await postForm(`${server.origin}${OAUTH_PATHS.revocation}`, fields, headers)).status;
}

/** Registers a client from an address; returns the response. */
async function register(server: OAuthTestServer, address: string): Promise<Response> {
  return await fetch(`${server.origin}${OAUTH_PATHS.registration}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": address },
    body: JSON.stringify({
      redirect_uris: [LOCAL_REDIRECT_URI],
      token_endpoint_auth_method: "none",
    }),
  });
}

/** Sends `perSource` requests from each of `sources` addresses; returns every status. */
async function fromEach(
  sources: number,
  perSource: number,
  send: (address: string) => Promise<number>,
): Promise<number[]> {
  const statuses: number[] = [];
  for (let source = 0; source < sources; source += 1) {
    for (let sent = 0; sent < perSource; sent += 1) {
      statuses.push(await send(strangerAddress(source)));
    }
  }
  return statuses;
}

describe("a stranger who names no client the server knows", () => {
  it.each([
    ["an unknown id", () => "nobody"],
    ["a document address on a host off the list", () => "https://elsewhere.example/client.json"],
  ])(
    "cannot hold the server-wide ceiling with %s, from any number of addresses",
    async (_kind, id) => {
      const server = await start();

      const stranger = await fromEach(
        SOURCES_TO_FILL_SIGN_INS * 2,
        MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE + 1,
        (address) => authorize(server, id(), address),
      );
      const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

      expect(stranger.filter((status) => status === HTTP_BAD_REQUEST)).toHaveLength(
        SOURCES_TO_FILL_SIGN_INS * 2 * MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      );
      expect(stranger.filter((status) => status === HTTP_TOO_MANY_REQUESTS)).toHaveLength(
        SOURCES_TO_FILL_SIGN_INS * 2,
      );
      expect(operator).toBe(HTTP_SEE_OTHER);
    },
  );

  it("refuses only its own address once that address's window is spent", async () => {
    const server = await start();
    await fromEach(1, MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE, (address) =>
      authorize(server, "nobody", address),
    );

    const stranger = await authorize(server, LOCAL_CLIENT_ID, strangerAddress(0));
    const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(stranger).toBe(HTTP_TOO_MANY_REQUESTS);
    expect(operator).toBe(HTTP_SEE_OTHER);
  });
});

describe("a stranger who names a client the server knows", () => {
  it("holds the server-wide ceiling with a public client's id from ten addresses, as before", async () => {
    const server = await start();

    const stranger = await fromEach(
      SOURCES_TO_FILL_SIGN_INS,
      MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      (address) => authorize(server, LOCAL_CLIENT_ID, address),
    );
    const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(stranger.every((status) => status === HTTP_SEE_OTHER)).toBe(true);
    expect(operator).toBe(HTTP_TOO_MANY_REQUESTS);
  });

  it("does not hold it from one address fewer", async () => {
    const server = await start();

    await fromEach(
      SOURCES_TO_FILL_SIGN_INS - 1,
      MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      (address) => authorize(server, LOCAL_CLIENT_ID, address),
    );
    const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(operator).toBe(HTTP_SEE_OTHER);
  });

  it("holds it the same way with a client it registered itself", async () => {
    const server = await start({ dynamicRegistration: true });
    const registered = (await (await register(server, strangerAddress(0))).json()) as {
      client_id: string;
    };

    await fromEach(
      SOURCES_TO_FILL_SIGN_INS,
      MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      (address) => authorize(server, registered.client_id, address),
    );
    const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(operator).toBe(HTTP_TOO_MANY_REQUESTS);
  });

  it("costs the operator nothing to retry while it is held, as before", async () => {
    let time = Date.now();
    const server = await start({ now: () => time });
    await fromEach(
      SOURCES_TO_FILL_SIGN_INS,
      MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      (address) => authorize(server, LOCAL_CLIENT_ID, address),
    );

    const retries: string[] = [];
    for (let sent = 0; sent <= MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE; sent += 1) {
      time += RETRY_INTERVAL_MS;
      const params = { client_id: LOCAL_CLIENT_ID, redirect_uri: LOCAL_REDIRECT_URI };
      retries.push(await (await openAuthorization(server, params, OPERATOR)).text());
    }
    time += CEILING_WINDOW_MS;
    const onceStopped = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(retries.every((page) => page.includes("started on this server"))).toBe(true);
    expect(onceStopped).toBe(HTTP_SEE_OTHER);
  });
});

describe("a stranger who makes the server fetch documents", () => {
  it.each([
    ["the token endpoint", exchangeCode],
    ["the revocation endpoint", revoke],
    ["the authorization endpoint", authorize],
  ])("fetches no more than its address's share through %s", async (_route, send) => {
    const server = await start();

    await fromEach(1, MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE, (address) =>
      send(server, unknownDocumentId(), address),
    );
    const newClient = await authorizeHostedClient(server, OPERATOR);

    expect(server.documents.fetched).toHaveLength(
      MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE + 1,
    );
    expect(newClient).toBe(HTTP_SEE_OTHER);
  });

  it("needs four addresses to hold the fetch ceiling, which refuses only clients not cached", async () => {
    const server = await start();
    await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    await fromEach(
      SOURCES_TO_FILL_FETCHES,
      MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
      (address) => exchangeCode(server, unknownDocumentId(), address),
    );
    const newClient = await authorizeHostedClient(server, OPERATOR);
    const cachedClient = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(server.documents.fetched).toHaveLength(MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE);
    expect(newClient).toBe(HTTP_BAD_REQUEST);
    expect(cachedClient).toBe(HTTP_SEE_OTHER);
  });

  it("does not hold it from one address fewer", async () => {
    const server = await start();

    await fromEach(
      SOURCES_TO_FILL_FETCHES - 1,
      MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE,
      (address) => exchangeCode(server, unknownDocumentId(), address),
    );
    const newClient = await authorizeHostedClient(server, OPERATOR);

    expect(newClient).toBe(HTTP_SEE_OTHER);
  });
});

describe("a stranger who registers clients", () => {
  it("registers no more than its address's share; the operator still registers", async () => {
    const server = await start({ dynamicRegistration: true });

    const stranger = await fromEach(
      1,
      MAX_NEW_REGISTRATIONS_PER_MINUTE,
      async (address) => (await register(server, address)).status,
    );
    const operator = await register(server, OPERATOR);

    expect(stranger.filter((status) => status === HTTP_CREATED)).toHaveLength(
      MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
    );
    expect(operator.status).toBe(HTTP_CREATED);
  });

  it("needs three addresses to hold the registration ceiling", async () => {
    const server = await start({ dynamicRegistration: true });

    await fromEach(
      SOURCES_TO_FILL_REGISTRATIONS,
      MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
      async (address) => (await register(server, address)).status,
    );
    const operator = await register(server, OPERATOR);

    expect(operator.status).toBe(HTTP_TOO_MANY_REQUESTS);
    expect(((await operator.json()) as { error_description: string }).error_description).toContain(
      "on this server",
    );
  });
});

describe("behind a proxy the operator has not listed", () => {
  it("lets three requests a minute from anyone, with any client id, refuse everyone, as before", async () => {
    const server = await start({ trustedProxies: [] });

    await fromEach(1, MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE, (address) =>
      authorize(server, "nobody", address),
    );
    const operator = await authorize(server, LOCAL_CLIENT_ID, OPERATOR);

    expect(operator).toBe(HTTP_TOO_MANY_REQUESTS);
  });
});

describe("a stranger with as many addresses as the table counts", () => {
  /** The authorization handler over a library that knows no client, with the real ceilings. */
  function handlerKnowingNoClient() {
    const provider = { Client: { find: async () => undefined } } as unknown as Provider;
    const limits = {
      perSource: MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
      perServer: MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
    };
    return createAuthorizationHandler({
      provider,
      forward: async () => undefined,
      redirects: new RedirectAllowList(),
      ceiling: new SourceCeiling(limits, () => 0),
      sourceOf: (request) => String(request.headers["x-forwarded-for"]),
      serverTier: "full",
      origin: new URL("http://127.0.0.1:1"),
    });
  }

  /** One request with an unknown client from an address; returns the status. */
  async function send(handler: ReturnType<typeof handlerKnowingNoClient>, address: string) {
    const target = `/oauth/authorize?client_id=nobody&redirect_uri=${LOCAL_REDIRECT_URI}`;
    const response = new FakeResponse();
    await handler(fakeRequest(target, { "x-forwarded-for": address }), response.asServerResponse());
    return response.statusCode;
  }

  it("fills the table, then refuses every new address once the shared window is spent", async () => {
    const handler = handlerKnowingNoClient();
    for (let source = 0; source < MAX_COUNTED_SOURCES; source += 1) {
      await send(handler, `stranger-${source}`);
    }

    const shared: number[] = [];
    for (let sent = 0; sent <= MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE; sent += 1) {
      shared.push(await send(handler, `newcomer-${sent}`));
    }

    expect(shared.slice(0, -1).every((status) => status === HTTP_BAD_REQUEST)).toBe(true);
    expect(shared.at(-1)).toBe(HTTP_TOO_MANY_REQUESTS);
  });

  it("does not refuse a new address one address short of filling it", async () => {
    const handler = handlerKnowingNoClient();
    for (let source = 0; source < MAX_COUNTED_SOURCES - 1; source += 1) {
      await send(handler, `stranger-${source}`);
    }

    const newcomers: number[] = [];
    for (let sent = 0; sent <= MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE; sent += 1) {
      newcomers.push(await send(handler, `newcomer-${sent}`));
    }

    expect(newcomers.every((status) => status === HTTP_BAD_REQUEST)).toBe(true);
  });
});
