import { createServer, type Server } from "node:net";
import type Provider from "oidc-provider";
import { afterEach, describe, expect, it } from "vitest";
import {
  CLIENT_METADATA_HOST,
  DISALLOWED_REDIRECT_CLIENT_ID,
  JWT_ONLY_CLIENT_ID,
  NO_TIER_CLIENT_ID,
} from "../../../../test-support/oauth/client-metadata-documents.js";
import { FakeResponse, fakeRequest } from "../../../../test-support/oauth/fake-http.js";
import { OAuthBrowser, parseForm } from "../../../../test-support/oauth/oauth-browser.js";
import { authorizationUrl, pkcePair } from "../../../../test-support/oauth/oauth-requests.js";
import {
  FAKE_OPERATOR_PASSWORD,
  LOOPBACK_PROXY,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { RedirectAllowList } from "../redirect-allow-list.js";
import {
  CEILING_WINDOW_MS,
  MAX_NEW_AUTHORIZATIONS_PER_MINUTE,
  MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
  SourceCeiling,
} from "../request-ceiling.js";
import { createAuthorizationHandler, createResumeHandler } from "./authorization-request.js";

const servers: OAuthTestServer[] = [];
const sockets: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
  for (const socket of sockets.splice(0)) {
    await new Promise((resolve) => socket.close(resolve));
  }
});

/** Starts a server that is closed after the test. */
async function start(options: OAuthTestServerOptions = {}): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer(options);
  servers.push(server);
  return server;
}

/**
 * Opens an authorization for the local client, changed by `params`, in a new browser, from an
 * address a trusted proxy forwards when one is given.
 */
async function authorize(
  server: OAuthTestServer,
  params: Record<string, string | undefined>,
  address?: string,
) {
  const headers: Record<string, string> =
    address === undefined ? {} : { "x-forwarded-for": address };
  const browser = new OAuthBrowser(server.origin, headers);
  return await browser.open(authorizationUrl(server.origin, pkcePair(), params));
}

/** Opens `count` authorizations from an address; returns their statuses. */
async function authorizeMany(
  server: OAuthTestServer,
  count: number,
  address: string,
): Promise<(number | undefined)[]> {
  const statuses: (number | undefined)[] = [];
  for (let made = 0; made < count; made += 1) {
    statuses.push((await authorize(server, {}, address)).page?.status);
  }
  return statuses;
}

/**
 * Fills what is left of the server-wide ceiling from as many addresses as it takes, none past
 * its own ceiling. Returns every status.
 */
async function fillServerCeiling(
  server: OAuthTestServer,
  alreadyTaken = 0,
): Promise<(number | undefined)[]> {
  const perSource = MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE;
  const statuses: (number | undefined)[] = [];
  for (let taken = alreadyTaken; taken < MAX_NEW_AUTHORIZATIONS_PER_MINUTE; taken += perSource) {
    const count = Math.min(perSource, MAX_NEW_AUTHORIZATIONS_PER_MINUTE - taken);
    statuses.push(...(await authorizeMany(server, count, `198.51.100.${taken}`)));
  }
  return statuses;
}

describe("the redirect allow-list", () => {
  it.each([
    ["a loopback callback at any port", "http://127.0.0.1:61234/callback"],
    ["a loopback callback without a port", "http://localhost/callback"],
  ])("lets %s through", async (_label, redirect_uri) => {
    const server = await start();

    const { page } = await authorize(server, { redirect_uri });

    expect(page?.status).toBe(200);
  });

  it.each([
    ["another host", "https://attacker.example/callback"],
    ["a host that only starts like loopback", "http://localhost.attacker.example/callback"],
    ["a loopback address with credentials", "http://user@localhost:61234/callback"],
    ["https on loopback", "https://localhost:61234/callback"],
    ["another loopback path", "http://localhost:61234/other"],
    [
      "a loopback callback with a query",
      "http://localhost:61234/callback?next=https://attacker.example",
    ],
  ])("refuses %s before the library sees it", async (_label, redirect_uri) => {
    const server = await start();

    const { page } = await authorize(server, { redirect_uri });

    expect(page?.status).toBe(400);
    expect(page?.html).toContain("Redirect not allowed");
    expect(server.documents.fetched).toEqual([]);
  });

  it("refuses a request without a redirect URI", async () => {
    const server = await start();

    const { page } = await authorize(server, { redirect_uri: undefined });

    expect(page?.status).toBe(400);
  });

  it("refuses a client whose own document names a redirect URI off the list", async () => {
    const server = await start();
    const params = {
      client_id: DISALLOWED_REDIRECT_CLIENT_ID,
      redirect_uri: "http://localhost:61234/callback",
    };

    const { page, callback } = await authorize(server, params);

    expect(callback).toBeUndefined();
    expect(page?.status).toBe(400);
  });

  it("lets through a redirect URI the operator adds", async () => {
    const extra = "https://app.example.com/oauth/callback";
    const server = await start({ dynamicRegistration: true, redirectUris: [extra] });
    const registration = await fetch(`${server.origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [extra], token_endpoint_auth_method: "none" }),
    });
    const { client_id } = (await registration.json()) as { client_id: string };

    const { page } = await authorize(server, { client_id, redirect_uri: extra });

    expect(page?.status).toBe(200);
  });
});

describe("the client", () => {
  it.each([
    ["no client id", undefined],
    ["a document that does not exist", `https://${CLIENT_METADATA_HOST}/oauth/missing.json`],
    ["a document that needs JWT authentication", JWT_ONLY_CLIENT_ID],
    ["an unregistered client id", "never-registered"],
  ])("is refused for %s", async (_label, client_id) => {
    const server = await start();

    const { page } = await authorize(server, { client_id });

    expect(page?.status).toBe(400);
    expect(page?.html).toContain("Unknown client");
  });

  it("is refused when its own scope holds no tier", async () => {
    const server = await start();

    const { page } = await authorize(server, { client_id: NO_TIER_CLIENT_ID });

    expect(page?.status).toBe(400);
    expect(page?.html).toContain("No tier to give");
  });

  it("is refused without a connection when its document is on a host off the list", async () => {
    const connections: number[] = [];
    const socket = createServer((connection) => {
      connections.push(1);
      connection.destroy();
    });
    sockets.push(socket);
    await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
    const address = socket.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const server = await start({ realFetch: true });

    const results = await Promise.all(
      [
        `https://127.0.0.1:${port}/client.json`,
        `https://localhost:${port}/client.json`,
        `http://127.0.0.1:${port}/client.json`,
      ].map(async (client_id) => (await authorize(server, { client_id })).page?.status),
    );

    expect(results).toEqual([400, 400, 400]);
    expect(connections).toEqual([]);
  });

  it("leaves a request that names the scope twice for the library to refuse", async () => {
    const server = await start();
    const url = authorizationUrl(server.origin, pkcePair());
    url.searchParams.append("scope", "orca:observe");
    url.searchParams.append("scope", "orca:full");

    const { callback } = await new OAuthBrowser(server.origin).open(url);

    expect(callback?.searchParams.get("error")).toBe("invalid_request");
  });
});

describe("the ceiling on new authorizations", () => {
  const STRANGER = "203.0.113.7";
  const OPERATOR = "192.0.2.20";

  it("refuses one address past its own ceiling until its window ends; others still start", async () => {
    let time = Date.now();
    const server = await start({ now: () => time, trustedProxies: LOOPBACK_PROXY });

    const stranger = await authorizeMany(
      server,
      MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE + 1,
      STRANGER,
    );
    const refused = await authorize(server, {}, STRANGER);
    const operator = await authorize(server, {}, OPERATOR);
    time += CEILING_WINDOW_MS;
    const afterWindow = await authorize(server, {}, STRANGER);

    expect(stranger).toEqual([200, 200, 200, 429]);
    expect(refused.page?.html).toContain("started from your address in the last minute");
    expect(operator.page?.status).toBe(200);
    expect(afterWindow.page?.status).toBe(200);
  });

  it("refuses everyone past the server-wide ceiling until its window ends", async () => {
    let time = Date.now();
    const server = await start({ now: () => time, trustedProxies: LOOPBACK_PROXY });

    await fillServerCeiling(server);
    const refused = await authorize(server, {}, OPERATOR);
    time += CEILING_WINDOW_MS;
    const afterWindow = await authorize(server, {}, OPERATOR);

    expect(refused.page?.status).toBe(429);
    expect(refused.page?.html).toContain("started on this server in the last minute");
    expect(afterWindow.page?.status).toBe(200);
  });

  it("takes nothing server-wide for a request its own address's ceiling refused", async () => {
    const time = Date.now();
    const server = await start({ now: () => time, trustedProxies: LOOPBACK_PROXY });
    await authorizeMany(server, MAX_NEW_AUTHORIZATIONS_PER_MINUTE * 2, STRANGER);

    const others = await fillServerCeiling(server, MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE);
    const refused = await authorize(server, {}, OPERATOR);

    expect(others.every((status) => status === 200)).toBe(true);
    expect(others).toHaveLength(
      MAX_NEW_AUTHORIZATIONS_PER_MINUTE - MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE,
    );
    expect(refused.page?.html).toContain("started on this server");
  });

  it("counts every client of an untrusted peer as one address", async () => {
    const time = Date.now();
    const server = await start({ now: () => time });

    await authorizeMany(server, MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE, STRANGER);
    const operator = await authorize(server, {}, OPERATOR);

    expect(operator.page?.status).toBe(429);
    expect(operator.page?.html).toContain("from your address");
  });

  it("is taken before the client is looked up, so a refused flood fetches nothing", async () => {
    const time = Date.now();
    const server = await start({ now: () => time });
    for (let count = 0; count < MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE; count += 1) {
      await authorize(server, {
        client_id: `https://${CLIENT_METADATA_HOST}/oauth/flood-${count}.json`,
      });
    }
    const fetchedBefore = server.documents.fetched.length;

    const refused = await authorize(server, {
      client_id: `https://${CLIENT_METADATA_HOST}/oauth/one-more.json`,
    });

    expect(refused.page?.status).toBe(429);
    expect(server.documents.fetched).toHaveLength(fetchedBefore);
  });
});

describe("the resume step", () => {
  it("does not re-run a sign-in resumed before the page decided it", async () => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);
    const { page } = await browser.open(authorizationUrl(server.origin, pkcePair()));
    const rowsBefore = interactionRows(server);

    const resumed = await browser.open(resumeUrl(server, browser));
    const rowsAfter = interactionRows(server);
    const form = parseForm(page?.html ?? "") ?? { action: "", fields: {} };
    const input = { password: FAKE_OPERATOR_PASSWORD, tier: "observe" };
    const decided = await browser.follow(await browser.submit(form, input));

    expect(resumed.page?.status).toBe(400);
    expect(resumed.page?.html).toContain("Sign-in not decided");
    expect(rowsAfter).toEqual(rowsBefore);
    expect(decided.callback?.searchParams.get("code")).toBeTruthy();
  });

  it("refuses an interaction that does not exist", async () => {
    const server = await start();

    const response = await fetch(`${server.origin}/oauth/authorize/unknownInteraction1`);

    expect(response.status).toBe(400);
    expect(interactionRows(server)).toEqual([]);
  });
});

/** Every interaction row, with its expiry. */
function interactionRows(server: OAuthTestServer): unknown[] {
  const query = "SELECT record_key, expires_at FROM oauth_record WHERE model = 'Interaction'";
  return server.database.prepare(query).all();
}

/** The resume step's URL: the path of the cookie the library set for it. */
function resumeUrl(server: OAuthTestServer, browser: OAuthBrowser): URL {
  const cookie = browser.setCookies.find((setCookie) =>
    setCookie.startsWith("_interaction_resume="),
  );
  const path = /path=([^;]+)/i.exec(cookie ?? "")?.[1];
  if (path === undefined) {
    throw new Error("The library set no resume cookie");
  }
  return new URL(path, server.origin);
}

describe("the handler", () => {
  /** The handler over a library whose client lookup fails. */
  function failingHandler() {
    const provider = {
      Client: {
        find: async () => {
          throw new Error("disk failed");
        },
      },
    } as unknown as Provider;
    return createAuthorizationHandler({
      provider,
      forward: async () => undefined,
      redirects: new RedirectAllowList(),
      ceiling: new SourceCeiling({ perSource: 1, perServer: 1 }, Date.now),
      sourceOf: () => "192.0.2.1",
      serverTier: "full",
      origin: new URL("http://127.0.0.1:1"),
    });
  }

  it("passes on a storage failure while looking up the client", async () => {
    const request = fakeRequest(
      "/oauth/authorize?client_id=x&redirect_uri=http://localhost/callback",
    );

    await expect(failingHandler()(request, new FakeResponse().asServerResponse())).rejects.toThrow(
      "disk failed",
    );
  });

  it("refuses a request without a target", async () => {
    const request = fakeRequest("/");
    request.url = undefined;
    const response = new FakeResponse();

    await failingHandler()(request, response.asServerResponse());

    expect(response.statusCode).toBe(400);
  });

  it("refuses on this server a known client whose lookup outlasted the last server-wide slot", async () => {
    let finishLookups = () => {};
    const lookupsWait = new Promise<void>((resolve) => {
      finishLookups = resolve;
    });
    const provider = {
      Client: { find: async () => lookupsWait.then(() => ({ scope: undefined })) },
    } as unknown as Provider;
    const ceiling = new SourceCeiling({ perSource: 1, perServer: 1 }, Date.now);
    const handler = createAuthorizationHandler({
      provider,
      forward: async () => undefined,
      redirects: new RedirectAllowList(),
      ceiling,
      sourceOf: (request) => String(request.headers["x-forwarded-for"]),
      serverTier: "full",
      origin: new URL("http://127.0.0.1:1"),
    });
    const target = "/oauth/authorize?client_id=known&redirect_uri=http://localhost/callback";
    const responses = [new FakeResponse(), new FakeResponse()];

    const both = responses.map((response, index) =>
      handler(
        fakeRequest(target, { "x-forwarded-for": `192.0.2.${index + 1}` }),
        response.asServerResponse(),
      ),
    );
    finishLookups();
    await Promise.all(both);

    expect(responses[0]?.statusCode).not.toBe(429);
    expect(responses[1]?.statusCode).toBe(429);
    expect(responses[1]?.body).toContain("started on this server");
  });

  it("refuses a resume step without a target", async () => {
    const provider = { Interaction: { find: async () => undefined } } as unknown as Provider;
    const request = fakeRequest("/");
    request.url = undefined;
    const response = new FakeResponse();

    await createResumeHandler(
      provider,
      async () => undefined,
      new URL("http://127.0.0.1:1"),
    )(request, response.asServerResponse());

    expect(response.statusCode).toBe(400);
  });
});
