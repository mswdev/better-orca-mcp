import { request as httpRequest } from "node:http";
import type Provider from "oidc-provider";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import {
  HOSTILE_CLIENT_NAME,
  HOSTILE_NAME_CLIENT_ID,
} from "../../../../test-support/oauth/client-metadata-documents.js";
import { FakeResponse, fakeRequest } from "../../../../test-support/oauth/fake-http.js";
import {
  OAuthBrowser,
  type ParsedForm,
  parseForm,
  type SeenPage,
} from "../../../../test-support/oauth/oauth-browser.js";
import { authorizationUrl, pkcePair } from "../../../../test-support/oauth/oauth-requests.js";
import {
  FAKE_OPERATOR_PASSWORD,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import { openTemporaryOAuthStore } from "../../../../test-support/oauth-storage.js";
import { createModelAdapterFactory } from "../../model-adapter.js";
import { MAX_GRANTS } from "../../storage-limits.js";
import { oauthUrlsFor } from "../oauth-urls.js";
import { MAX_FAILED_LOGINS, OperatorLogin } from "../operator-login.js";
import { MAX_OAUTH_REQUEST_BODY_BYTES } from "../request-body.js";
import { InteractionFormGuard } from "./form-token.js";
import { InteractionPages } from "./interaction-handlers.js";

const servers: OAuthTestServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/** Starts a server that is closed after the test. */
async function start(options: OAuthTestServerOptions = {}): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer(options);
  servers.push(server);
  return server;
}

/** A browser at the page of a new authorization. */
interface OpenPage {
  readonly browser: OAuthBrowser;
  readonly page: SeenPage;
  readonly form: ParsedForm;
}

/** Opens the page of a new authorization in a new browser, or the one given. */
async function openPage(
  server: OAuthTestServer,
  params: Record<string, string | undefined> = {},
  browser = new OAuthBrowser(server.origin),
): Promise<OpenPage> {
  const { page } = await browser.open(authorizationUrl(server.origin, pkcePair(), params));
  const form = parseForm(page?.html ?? "");
  if (page === undefined || form === undefined) {
    throw new Error(`No consent page: ${page?.status}`);
  }
  return { browser, page, form };
}

/** Submits the open page's form and follows where it leads. */
async function submit(
  open: OpenPage,
  input: { password: string; tier?: string; deny?: boolean },
  headers: Record<string, string> = {},
) {
  return await open.browser.follow(await open.browser.submit(open.form, input, headers));
}

describe("the consent page", () => {
  it("shows the client, where the approval goes and every offered tier, with nothing chosen", async () => {
    const server = await start();

    const { page } = await openPage(server);

    expect(page.status).toBe(200);
    expect(page.html).toContain("Local client");
    expect(page.html).toContain("client.example.com");
    expect(page.html).toContain("http://localhost:43210/callback");
    expect(page.html).toContain("running commands on every paired machine");
    expect(page.html).not.toContain("checked");
  });

  it("sends the headers that keep it out of frames, caches and referrers", async () => {
    const server = await start();

    const { page } = await openPage(server);

    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self' http://localhost:43210");
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.html).not.toMatch(/<script|<link|src=/);
  });

  it("escapes a hostile client name and redirect URI", async () => {
    const hostileRedirect = "https://app.example.com/callback?a=1&b='x'";
    const server = await start({ dynamicRegistration: true, redirectUris: [hostileRedirect] });
    const registered = await fetch(`${server.origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: HOSTILE_CLIENT_NAME,
        redirect_uris: [hostileRedirect],
        token_endpoint_auth_method: "none",
      }),
    });
    const { client_id } = (await registered.json()) as { client_id: string };

    const fromDocument = await openPage(server, { client_id: HOSTILE_NAME_CLIENT_ID });
    const fromRegistration = await openPage(server, { client_id, redirect_uri: hostileRedirect });

    for (const { page } of [fromDocument, fromRegistration]) {
      expect(page.html).not.toContain("<script>");
      expect(page.html).not.toContain("<img");
      expect(page.html).not.toContain("‮");
      expect(page.html).toContain(
        "&lt;script&gt;alert(1)&lt;/script&gt;&quot;&gt;&lt;img src=x&gt;evilname",
      );
    }
    expect(fromRegistration.page.html).toContain(
      "https://app.example.com/callback?a=1&amp;b=&#39;x&#39;",
    );
  });
});

describe("a submission", () => {
  it("returns the browser to the client with a code when the password and tier are right", async () => {
    const server = await start();
    const open = await openPage(server);

    const stop = await submit(open, { password: FAKE_OPERATOR_PASSWORD, tier: "observe" });

    expect(stop.callback?.searchParams.get("code")).toBeTruthy();
    expect(server.logLines.some((line) => line.msg === "OAuth client approved")).toBe(true);
  });

  it("returns the browser to the client with access_denied when the operator denies", async () => {
    const server = await start();
    const open = await openPage(server);

    const stop = await submit(open, { password: "", deny: true });

    expect(stop.callback?.searchParams.get("error")).toBe("access_denied");
  });

  it.each([
    ["no form token", { form_token: undefined }],
    ["a wrong form token", { form_token: "forged" }],
  ])("is refused with %s", async (_label, change) => {
    const server = await start();
    const open = await openPage(server);
    const fields = { ...open.form.fields, ...change };
    const form = {
      ...open.form,
      fields: Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ) as Record<string, string>,
    };

    const stop = await open.browser.follow(
      await open.browser.submit(form, { password: FAKE_OPERATOR_PASSWORD, tier: "observe" }),
    );

    expect(stop.page?.status).toBe(403);
  });

  it("is refused with the form token of another sign-in", async () => {
    const server = await start();
    const first = await openPage(server);
    const second = await openPage(server);

    const stop = await submit(
      { ...second, form: first.form },
      { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    );

    expect(stop.page?.status).toBe(403);
  });

  it.each([
    ["another site", { "sec-fetch-site": "cross-site" }],
    ["another origin", { origin: "https://attacker.example" }],
  ])("is refused when the browser says it came from %s", async (_label, headers) => {
    const server = await start();
    const open = await openPage(server);

    const stop = await submit(open, { password: FAKE_OPERATOR_PASSWORD, tier: "observe" }, headers);

    expect(stop.page?.status).toBe(403);
  });

  it("is refused when replayed, before and after the browser returns to the client", async () => {
    const server = await start();
    const open = await openPage(server);
    const input = { password: FAKE_OPERATOR_PASSWORD, tier: "observe" };
    const response = await open.browser.submit(open.form, input);

    const beforeReturn = await submit(open, input);
    await open.browser.follow(response);
    const afterReturn = await submit(open, input);
    const elsewhere = await submit({ ...open, browser: new OAuthBrowser(server.origin) }, input);

    expect(beforeReturn.page?.html).toContain("Already decided");
    expect(afterReturn.page?.html).toContain("Sign-in expired");
    expect([beforeReturn, afterReturn, elsewhere].map((stop) => stop.page?.status)).toEqual([
      400, 400, 400,
    ]);
  });

  it.each([
    ["no tier", { tier: undefined }, "Choose what the client may do."],
    ["a tier that was not offered", { tier: "full" }, "That tier was not offered to this client."],
    ["a tier that does not exist", { tier: "root" }, "That tier was not offered to this client."],
  ])("is refused with %s", async (_label, change, message) => {
    const server = await start();
    const open = await openPage(server, { scope: "orca:observe" });

    const stop = await submit(open, { password: FAKE_OPERATOR_PASSWORD, ...change });

    expect(stop.page?.status).toBe(400);
    expect(stop.page?.html).toContain(message);
  });

  it("is refused with a tier above the server tier", async () => {
    const server = await start({ serverTier: "message" });
    const open = await openPage(server);

    const stop = await submit(open, { password: FAKE_OPERATOR_PASSWORD, tier: "full" });

    expect(stop.page?.status).toBe(400);
  });

  it("is refused when it is not a form", async () => {
    const server = await start();
    const open = await openPage(server);

    const response = await open.browser.send("POST", new URL(open.form.action, server.origin), {
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(415);
  });

  it("is refused when larger than the bound, without reading it whole", async () => {
    const server = await start();
    const open = await openPage(server);

    const status = await postOversizedForm(
      new URL(open.form.action, server.origin),
      cookieHeader(open.browser),
    );

    expect(status).toBe(413);
  });

  it("is refused when the sign-in is unknown", async () => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);

    const shown = await browser.open(new URL("/oauth/interaction", server.origin));
    const posted = await browser.follow(
      await browser.submit({ action: "/oauth/interaction", fields: {} }, { password: "" }),
    );

    expect(shown.page?.status).toBe(400);
    expect(posted.page?.status).toBe(400);
    expect(posted.page?.html).toContain("Sign-in expired");
  });
});

describe("the operator password", () => {
  it("is refused with a count and a generic message, and nothing typed is shown", async () => {
    const server = await start();
    const open = await openPage(server);

    const stop = await submit(open, { password: "typed-wrong-password", tier: "observe" });

    expect(stop.page?.status).toBe(401);
    expect(stop.page?.html).toContain(
      `Wrong password. ${MAX_FAILED_LOGINS - 1} more wrong passwords lock sign-in for 15 minutes.`,
    );
    expect(stop.page?.html).not.toContain("typed-wrong-password");
    expect(stop.page?.html).not.toContain("checked");
  });

  it("locks sign-in after too many wrong passwords, refuses the right one, and stays locked across a restart", async () => {
    const first = await startOAuthTestServer();
    const open = await openPage(first);
    const pages: (SeenPage | undefined)[] = [];
    for (let attempt = 0; attempt < MAX_FAILED_LOGINS; attempt += 1) {
      pages.push((await submit(open, { password: "wrong", tier: "observe" })).page);
    }
    const rightWhileLocked = await submit(open, {
      password: FAKE_OPERATOR_PASSWORD,
      tier: "observe",
    });
    await first.close(true);

    const second = await start({ directory: first.directory, port: first.port });
    const { page } = await new OAuthBrowser(second.origin).open(
      authorizationUrl(second.origin, pkcePair()),
    );

    expect(pages.map((seen) => seen?.status)).toEqual([401, 401, 401, 401, 429]);
    expect(pages[MAX_FAILED_LOGINS - 2]?.html).toContain("1 more wrong password locks sign-in");
    expect(rightWhileLocked.page?.status).toBe(429);
    expect(rightWhileLocked.callback).toBeUndefined();
    expect(page?.status).toBe(429);
    expect(page?.html).toContain("Sign-in locked");
    expect(second.logLines).toEqual([]);
  });
});

describe("approval", () => {
  it("refuses with a page when the store holds as many grants as it may", async () => {
    const server = await start();
    const grants = createModelAdapterFactory({ database: server.database })("Grant");
    for (let index = 0; index < MAX_GRANTS; index += 1) {
      await grants.upsert(`grant-${index}`, { accountId: "operator", clientId: "filler" }, 3600);
    }
    const open = await openPage(server);

    const stop = await submit(open, { password: FAKE_OPERATOR_PASSWORD, tier: "observe" });

    expect(stop.page?.status).toBe(503);
    expect(stop.page?.html).toContain("Too many approvals");
  });

  it("passes on storage failures other than a full store", async () => {
    const { pages, remove } = handlersOver(failingLibrary(new Error("disk failed")));

    await expect(
      pages.show(fakeRequest("/oauth/interaction"), new FakeResponse().asServerResponse()),
    ).rejects.toThrow("disk failed");
    remove();
  });

  it("passes on a failure to save the grant other than a full store", async () => {
    const { pages, remove } = handlersOver(
      libraryWith({ scope: "orca:observe", grantFailure: new Error("disk failed") }),
    );
    const body = new URLSearchParams({
      form_token: GUARD.tokenFor("interaction-1"),
      tier: "observe",
      password: FAKE_OPERATOR_PASSWORD,
      decision: "allow",
    });
    const request = fakeRequest(
      "/oauth/interaction",
      { "content-type": "application/x-www-form-urlencoded" },
      body.toString(),
    );

    await expect(pages.submit(request, new FakeResponse().asServerResponse())).rejects.toThrow(
      "disk failed",
    );
    remove();
  });

  it.each([
    ["no tier", "offline_access"],
    ["no scope at all", undefined],
  ])("refuses a sign-in that asks for %s", async (_label, scope) => {
    const { pages, remove } = handlersOver(libraryWith({ scope }));
    const response = new FakeResponse();

    await pages.show(fakeRequest("/oauth/interaction"), response.asServerResponse());

    expect(response.statusCode).toBe(400);
    expect(response.body).toContain("No tier to give");
    remove();
  });

  it("treats a missing password as a wrong one", async () => {
    const { pages, remove } = handlersOver(libraryWith({ scope: "orca:observe" }));
    const body = new URLSearchParams({
      form_token: GUARD.tokenFor("interaction-1"),
      tier: "observe",
      decision: "allow",
    });
    const request = fakeRequest(
      "/oauth/interaction",
      { "content-type": "application/x-www-form-urlencoded" },
      body.toString(),
    );
    const response = new FakeResponse();

    await pages.submit(request, response.asServerResponse());

    expect(response.statusCode).toBe(401);
    remove();
  });
});

const GUARD = new InteractionFormGuard("fake-cookie-key-for-tests", "http://127.0.0.1:1");

/** A library whose interaction lookup fails. */
function failingLibrary(error: Error): Provider {
  return {
    interactionDetails: async () => {
      throw error;
    },
  } as unknown as Provider;
}

/** A library with one open sign-in asking for `scope`, whose grants fail to save when asked. */
function libraryWith(options: { scope: string | undefined; grantFailure?: Error }): Provider {
  const interaction = {
    uid: "interaction-1",
    params: {
      client_id: "client-1",
      redirect_uri: "http://localhost/callback",
      scope: options.scope,
    },
  };
  class FailingGrant {
    addResourceScope() {}
    rejectResourceScope() {}
    addOIDCScope() {}
    rejectOIDCScope() {}
    async save(): Promise<string> {
      throw options.grantFailure;
    }
  }
  const Client = { find: async () => undefined };
  return {
    interactionDetails: async () => interaction,
    Grant: FailingGrant,
    Client,
  } as unknown as Provider;
}

/** The handlers over a library, with a temporary store to remove after. */
function handlersOver(provider: Provider): { pages: InteractionPages; remove: () => void } {
  const store = openTemporaryOAuthStore();
  const urls = oauthUrlsFor("http://127.0.0.1:1");
  const pages = new InteractionPages({
    provider,
    login: new OperatorLogin({ database: store.database, password: FAKE_OPERATOR_PASSWORD }),
    guard: GUARD,
    urls,
    serverTier: "full",
    database: store.database,
    logger: pino({ enabled: false }),
  });
  return { pages, remove: store.remove };
}

/** The browser's cookies as a header. */
function cookieHeader(browser: OAuthBrowser): string {
  return browser.setCookies.map((cookie) => cookie.split(";")[0]).join("; ");
}

/**
 * Declares a body over the bound and sends only the first bytes of it: the page answers without
 * waiting for the rest.
 */
async function postOversizedForm(url: URL, cookie: string): Promise<number> {
  const headers = {
    "content-type": "application/x-www-form-urlencoded",
    "content-length": String(MAX_OAUTH_REQUEST_BODY_BYTES * 4),
    cookie,
    origin: "null",
  };
  return await new Promise((resolve, reject) => {
    const outgoing = httpRequest(url, { method: "POST", headers }, (incoming) => {
      incoming.resume();
      resolve(incoming.statusCode ?? 0);
      outgoing.destroy();
    });
    outgoing.on("error", reject);
    outgoing.write("a".repeat(MAX_OAUTH_REQUEST_BODY_BYTES + 1));
  });
}
