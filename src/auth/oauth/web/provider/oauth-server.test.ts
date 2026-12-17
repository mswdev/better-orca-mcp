import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AdapterFactory } from "oidc-provider";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOSTED_CLIENT_ID,
  JWT_PREFERRING_CLIENT_ID,
  LOCAL_CLIENT_ID,
  NARROW_SCOPE_CLIENT_ID,
} from "../../../../test-support/oauth/client-metadata-documents.js";
import {
  OAuthBrowser,
  parseForm,
  type SeenPage,
} from "../../../../test-support/oauth/oauth-browser.js";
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
  FAKE_BEARER_TOKEN,
  FAKE_OPERATOR_PASSWORD,
  LOOPBACK_PROXY,
  type OAuthTestServer,
  type OAuthTestServerOptions,
  startOAuthTestServer,
} from "../../../../test-support/oauth/oauth-test-server.js";
import {
  callToolAs,
  MemoryOAuthClient,
  signIn,
} from "../../../../test-support/oauth/sdk-oauth-client.js";
import {
  addConsumedRefreshTokens,
  openTemporaryOAuthStore,
} from "../../../../test-support/oauth-storage.js";
import { listGrants } from "../../grant-records.js";
import { loadOrCreateOAuthKeys } from "../../oauth-keys.js";
import {
  MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT,
  MAX_REFRESH_TOKENS_PER_GRANT,
  MODEL_STORAGE_RULES,
} from "../../storage-limits.js";
import {
  CEILING_WINDOW_MS,
  MAX_NEW_REGISTRATIONS_PER_MINUTE,
  MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE,
} from "../request-ceiling.js";
import { createOAuthServer, reportLibraryEvents } from "./oauth-server.js";
import { GRANT_TTL_SECONDS } from "./provider-configuration.js";

const WORKTREE_LIST_TOOL = "orca_worktree_list";
/** Key strings shorter than this are names and algorithms, not key material. */
const MIN_SECRET_LENGTH = 16;
/** A syntactically plausible, unsigned DPoP proof: header, empty claims, fake signature. */
const FAKE_DPOP_PROOF = "eyJhbGciOiJFUzI1NiIsInR5cCI6ImRwb3Arand0In0.e30.c2ln";
const ONE_DAY_MS = 86_400_000;
const GRANT_TTL_MS = GRANT_TTL_SECONDS * 1000;
/** Refreshes past the 50 after which the store used to drop a grant's first used token. */
const PAST_THE_OLD_TRIM = 60;
/** Refreshes well past the most live refresh tokens a grant keeps. */
const PAST_EVERY_TRIM = 3 * MAX_REFRESH_TOKENS_PER_GRANT;
/**
 * How often {@link refreshRepeatedly} refreshes: at half a 10-minute access token's life, as an
 * honest client that refreshes early does, under each grant's ceiling.
 */
const HONEST_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const servers: OAuthTestServer[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    await server.close();
  }
});

/**
 * Starts a server that is closed after the test. Its clock reads `Date` at each call, so a test
 * that sets the system time moves the server's clock with the library's.
 */
async function start(options: OAuthTestServerOptions = {}): Promise<OAuthTestServer> {
  const server = await startOAuthTestServer({ now: () => Date.now(), ...options });
  servers.push(server);
  return server;
}

/** The SDK's state for the local metadata-document client. */
function localClient(): MemoryOAuthClient {
  const metadata = { client_name: "Local client", redirect_uris: [LOCAL_REDIRECT_URI] };
  return new MemoryOAuthClient(LOCAL_REDIRECT_URI, metadata, LOCAL_CLIENT_ID);
}

/** The SDK's state for a client that registers itself. */
function registeringClient(): MemoryOAuthClient {
  const metadata = {
    client_name: "Registered client",
    redirect_uris: [LOCAL_REDIRECT_URI],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
  return new MemoryOAuthClient(LOCAL_REDIRECT_URI, metadata);
}

/** The tiers a consent page offers. */
function offeredOn(page: SeenPage | undefined): string[] {
  return [...(page?.html ?? "").matchAll(/name="tier" value="([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );
}

/** Signs in by hand at the observe tier, and returns the tokens. */
async function observeTokens(server: OAuthTestServer) {
  const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
    input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
  });
  return tokens;
}

/** The tokens a refresh returns. */
interface RefreshedTokens {
  readonly access_token: string;
  readonly refresh_token: string;
}

/**
 * Refreshes `count` times in a row, each time with the token the last refresh returned, one
 * {@link HONEST_REFRESH_INTERVAL_MS} after the last. Time is moved, not waited for: `Date`, which
 * the server and the library both read, is set forward before each refresh.
 */
async function refreshRepeatedly(
  server: OAuthTestServer,
  firstRefreshToken: string,
  count: number,
): Promise<RefreshedTokens> {
  let newest: RefreshedTokens = { access_token: "", refresh_token: firstRefreshToken };
  vi.useFakeTimers({ toFake: ["Date"] });
  for (let index = 0; index < count; index += 1) {
    vi.setSystemTime(Date.now() + HONEST_REFRESH_INTERVAL_MS);
    const response = await refreshTokens(server.origin, newest.refresh_token);
    expect(response.status).toBe(200);
    newest = (await response.json()) as RefreshedTokens;
  }
  return newest;
}

/** Signs in through the SDK at a tier. */
async function sdkSignIn(server: OAuthTestServer, client: MemoryOAuthClient, tier: string) {
  const browser = new OAuthBrowser(server.origin);
  const input = { password: FAKE_OPERATOR_PASSWORD, tier };
  return { browser, result: await signIn(server.mcpUrl, client, { browser, input }) };
}

describe("the OAuth server", () => {
  it("signs in a metadata-document client, and its tier reaches the policy gate", async () => {
    const server = await start();
    const client = localClient();

    const { result } = await sdkSignIn(server, client, "message");
    await callToolAs(server.mcpUrl, client, WORKTREE_LIST_TOOL);

    expect(result.callback?.searchParams.get("iss")).toBe(server.origin);
    expect(server.gate.calls[0]?.auth).toEqual({
      scheme: "oauth",
      clientId: LOCAL_CLIENT_ID,
      clientName: "Local client",
      tier: "message",
      grantId: expect.any(String),
    });
  });

  it("signs in a client that registers itself when registration is on", async () => {
    const server = await start({ dynamicRegistration: true });
    const client = registeringClient();

    const { result } = await sdkSignIn(server, client, "observe");
    await callToolAs(server.mcpUrl, client, WORKTREE_LIST_TOOL);

    const [clientId] = client.clientIds();
    expect(clientId).not.toMatch(/^https:/);
    expect(result.pages[0]?.html).toContain("It registered itself with this server");
    expect(server.gate.calls[0]?.auth).toMatchObject({ clientId, clientName: "Registered client" });
  });

  it("refuses registration when it is off", async () => {
    const server = await start();

    const response = await fetch(`${server.origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [LOCAL_REDIRECT_URI] }),
    });

    expect(response.status).toBe(404);
  });

  it("refuses a registration whose redirect URI is not on the allow-list", async () => {
    const server = await start({ dynamicRegistration: true });
    const register = (redirect: string) =>
      fetch(`${server.origin}/oauth/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [redirect], token_endpoint_auth_method: "none" }),
      });

    const refused = await register("https://attacker.example/callback");
    const accepted = await register(LOCAL_REDIRECT_URI);

    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toBe("invalid_redirect_uri");
    expect(accepted.status).toBe(201);
  });

  it("lets a static bearer token and OAuth work side by side, OAuth first", async () => {
    const server = await start({ withBearer: true });
    const client = localClient();
    await sdkSignIn(server, client, "observe");

    const unauthenticated = await listTools(server.mcpUrl);
    const withBearer = await listTools(server.mcpUrl, FAKE_BEARER_TOKEN);
    await callToolAs(server.mcpUrl, client, WORKTREE_LIST_TOOL);

    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get("www-authenticate")).toContain("resource_metadata=");
    expect(withBearer.status).toBe(200);
    expect(server.gate.calls[0]?.auth.scheme).toBe("oauth");
  });

  it("caps a token's tier when the server tier is lowered later", async () => {
    const first = await startOAuthTestServer();
    const client = localClient();
    await sdkSignIn(first, client, "full");
    await first.close(true);

    const second = await start({
      directory: first.directory,
      port: first.port,
      serverTier: "observe",
    });
    await callToolAs(second.mcpUrl, client, WORKTREE_LIST_TOOL);

    expect(second.gate.calls[0]?.auth.tier).toBe("observe");
  });

  it("asks for the password on a second authorization in the same browser", async () => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);
    const input = { password: FAKE_OPERATOR_PASSWORD, tier: "observe" };

    const first = await signInManually(server.origin, browser, { input });
    const second = await signInManually(server.origin, browser, { input });

    expect(first.tokens?.access_token).toBeDefined();
    expect(second.pages.map((page) => page.status)).toEqual([200]);
    expect(second.pages[0]?.html).toContain('name="password"');
    expect(second.tokens?.access_token).toBeDefined();
  });
});

describe("the scopes a client asks for", () => {
  it.each([
    ["no scope", undefined, ["observe", "message", "full-confirm", "full"]],
    ["only offline_access", "offline_access", ["observe", "message", "full-confirm", "full"]],
    [
      "every tier",
      "orca:observe orca:message orca:full-confirm orca:full",
      ["observe", "message", "full-confirm", "full"],
    ],
    ["one tier", "orca:message", ["message"]],
  ])("offers a choice and issues one tier for %s", async (_label, scope, offered) => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);
    const tier = offered.at(-1) ?? "";

    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier },
      params: { scope },
    });

    expect(offeredOn(result.pages[0])).toEqual(offered);
    expect(result.tokens?.scope).toBe(`orca:${tier}`);
    expect(result.tokens?.refresh_token).toBeDefined();
  });

  it("offers only tiers up to the server tier, and the next authorization does not loop", async () => {
    const server = await start({ serverTier: "message" });
    const browser = new OAuthBrowser(server.origin);
    const scope = "orca:observe orca:message orca:full-confirm orca:full";
    const request = {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "message" },
      params: { scope },
    };

    const first = await signInManually(server.origin, browser, request);
    const second = await signInManually(server.origin, browser, request);

    expect(offeredOn(first.pages[0])).toEqual(["observe", "message"]);
    expect(first.tokens?.scope).toBe("orca:message");
    expect(second.pages).toHaveLength(1);
    expect(second.tokens?.scope).toBe("orca:message");
  });

  it("gives a client with a scope of its own only the tiers in it", async () => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);
    const params = { client_id: NARROW_SCOPE_CLIENT_ID };

    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
      params,
    });

    expect(offeredOn(result.pages[0])).toEqual(["observe"]);
    expect(result.tokens?.scope).toBe("orca:observe");
  });
});

describe("authorization and token requests", () => {
  it.each([
    [
      "no PKCE challenge",
      { code_challenge: undefined, code_challenge_method: undefined },
      "invalid_request",
    ],
    ["the plain PKCE method", { code_challenge_method: "plain" }, "invalid_request"],
    ["another resource", { resource: "https://other.example.com/mcp" }, "invalid_target"],
  ])("refuses %s back to the client", async (_label, params, error) => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);

    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD },
      params,
    });

    expect(result.callback?.searchParams.get("error")).toBe(error);
    expect(result.pages).toEqual([]);
  });

  it("honours the resource a client names", async () => {
    const server = await start();
    const browser = new OAuthBrowser(server.origin);
    const params = { resource: `${server.origin}/mcp` };

    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
      params,
    });

    expect((await listTools(server.mcpUrl, result.tokens?.access_token)).status).toBe(200);
  });

  it("rotates refresh tokens, and a replayed one revokes the whole grant", async () => {
    const server = await start();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });

    const rotated = (await (
      await refreshTokens(server.origin, tokens?.refresh_token ?? "")
    ).json()) as typeof tokens;
    const beforeReplay = await listTools(server.mcpUrl, rotated?.access_token);
    const replay = await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    const afterReplay = await listTools(server.mcpUrl, rotated?.access_token);
    const rotatedAfterReplay = await refreshTokens(server.origin, rotated?.refresh_token ?? "");

    expect(rotated?.refresh_token).not.toBe(tokens?.refresh_token);
    expect(beforeReplay.status).toBe(200);
    expect(replay.status).toBe(400);
    expect(afterReplay.status).toBe(401);
    expect(rotatedAfterReplay.status).toBe(400);
  });

  it.each([PAST_THE_OLD_TRIM, PAST_EVERY_TRIM])(
    "revokes the whole grant when its first refresh token comes back after %i refreshes",
    async (refreshes) => {
      const server = await start();
      const tokens = await observeTokens(server);
      const newest = await refreshRepeatedly(server, tokens?.refresh_token ?? "", refreshes);
      const beforeReplay = await listTools(server.mcpUrl, newest.access_token);

      const replay = await refreshTokens(server.origin, tokens?.refresh_token ?? "");

      expect(beforeReplay.status).toBe(200);
      expect(replay.status).toBe(400);
      expect(((await replay.json()) as { error?: string }).error).toBe("invalid_grant");
      expect((await listTools(server.mcpUrl, newest.access_token)).status).toBe(401);
      expect((await refreshTokens(server.origin, newest.refresh_token)).status).toBe(400);
      expect(listGrants(server.database, Date.now())).toEqual([]);
    },
  );

  it("revokes the grant when an old refresh token comes back with the scope it was given", async () => {
    const server = await start();
    const tokens = await observeTokens(server);
    const newest = await refreshRepeatedly(server, tokens?.refresh_token ?? "", PAST_THE_OLD_TRIM);

    const replay = await postForm(`${server.origin}/oauth/token`, {
      grant_type: "refresh_token",
      refresh_token: tokens?.refresh_token ?? "",
      client_id: LOCAL_CLIENT_ID,
      scope: tokens?.scope ?? "",
    });

    expect(tokens?.scope).toContain("orca:observe");
    expect(replay.status).toBe(400);
    expect((await listTools(server.mcpUrl, newest.access_token)).status).toBe(401);
    expect(listGrants(server.database, Date.now())).toEqual([]);
  });

  it("revokes the grant when an old refresh token comes back after its client revoked its access token", async () => {
    const server = await start();
    const tokens = await observeTokens(server);
    const newest = await refreshRepeatedly(server, tokens?.refresh_token ?? "", PAST_THE_OLD_TRIM);
    await postForm(`${server.origin}/oauth/revoke`, {
      token: newest.access_token,
      client_id: LOCAL_CLIENT_ID,
    });
    const grantsAfterRevocation = listGrants(server.database, Date.now());

    const replay = await refreshTokens(server.origin, tokens?.refresh_token ?? "");

    expect(grantsAfterRevocation).toHaveLength(1);
    expect(replay.status).toBe(400);
    expect(listGrants(server.database, Date.now())).toEqual([]);
  });

  it("revokes a grant at its next refresh once it has used up its refreshes, and says why", async () => {
    const server = await start();
    const tokens = await observeTokens(server);
    const grantId = listGrants(server.database, Date.now())[0]?.grantId ?? "";
    const count = MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT - 1;
    addConsumedRefreshTokens(server.database, {
      grantId,
      count,
      expiresAt: Date.now() + ONE_DAY_MS,
    });
    const last = await refreshRepeatedly(server, tokens?.refresh_token ?? "", 1);

    const refused = await refreshTokens(server.origin, last.refresh_token);

    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error?: string }).error).toBe("invalid_grant");
    expect((await listTools(server.mcpUrl, last.access_token)).status).toBe(401);
    expect(listGrants(server.database, Date.now())).toEqual([]);
    expect(
      server.logLines.filter((line) => line.grantId === grantId).map((line) => line.msg),
    ).toEqual([
      "OAuth client approved",
      "OAuth grant used up its refreshes; revoking it, so its client must be approved again",
      "OAuth grant revoked",
    ]);
  });

  it("ends a grant 30 days after approval, however recently its client refreshed", async () => {
    const realStart = Date.now();
    const clock = { time: realStart };
    const server = await start({ now: () => clock.time });
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    /** Moves the server's clock and the library's (`Date`) to a time after approval. */
    const moveTo = (sinceApproval: number) => {
      clock.time = realStart + sinceApproval;
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(clock.time);
    };

    moveTo(GRANT_TTL_MS - ONE_DAY_MS);
    const refreshed = await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    const rotated = (await refreshed.clone().json()) as typeof tokens;
    moveTo(GRANT_TTL_MS + ONE_DAY_MS);
    const afterExpiry = await refreshTokens(server.origin, rotated?.refresh_token ?? "");

    expect(refreshed.status).toBe(200);
    expect(afterExpiry.status).toBe(400);
    expect(((await afterExpiry.json()) as { error?: string }).error).toBe("invalid_grant");
  });

  it("revokes a token when its client asks, and with it the grant", async () => {
    const server = await start();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });

    const revoked = await postForm(`${server.origin}/oauth/revoke`, {
      token: tokens?.access_token ?? "",
      client_id: LOCAL_CLIENT_ID,
    });

    expect(revoked.status).toBe(200);
    expect((await listTools(server.mcpUrl, tokens?.access_token)).status).toBe(401);
    expect((await refreshTokens(server.origin, tokens?.refresh_token ?? "")).status).toBe(400);
  });

  it("refuses a token request sent from a web page on another origin", async () => {
    const server = await start();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    const fields = {
      grant_type: "refresh_token",
      refresh_token: tokens?.refresh_token ?? "",
      client_id: LOCAL_CLIENT_ID,
    };

    const response = await postForm(`${server.origin}/oauth/token`, fields, {
      origin: "https://app.example.com",
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("ignores a DPoP header on a token request and issues a plain bearer token", async () => {
    const server = await start();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    const fields = {
      grant_type: "refresh_token",
      refresh_token: tokens?.refresh_token ?? "",
      client_id: LOCAL_CLIENT_ID,
    };

    const response = await postForm(`${server.origin}/oauth/token`, fields, {
      dpop: FAKE_DPOP_PROOF,
    });
    const refreshed = (await response.json()) as { access_token: string; token_type: string };

    expect(response.status).toBe(200);
    expect(refreshed.token_type).toBe("Bearer");
    expect((await listTools(server.mcpUrl, refreshed.access_token)).status).toBe(200);
  });
});

describe("what the library reaches", () => {
  it("stores exactly the models the storage rules name", async () => {
    const reached = new Set<string>();
    const watch =
      (adapter: AdapterFactory): AdapterFactory =>
      (name) => {
        reached.add(name);
        return adapter(name);
      };
    const server = await start({ dynamicRegistration: true, wrapAdapter: watch });
    await sdkSignIn(server, registeringClient(), "observe");
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });

    await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    await refreshTokens(server.origin, tokens?.refresh_token ?? "");
    await postForm(`${server.origin}/oauth/revoke`, {
      token: "unknown-token",
      client_id: LOCAL_CLIENT_ID,
    });
    await postForm(`${server.origin}/oauth/token`, {
      grant_type: "authorization_code",
      code: "unknown-code",
      code_verifier: "unknown-verifier-unknown-verifier-unknown-verifier",
      redirect_uri: LOCAL_REDIRECT_URI,
      client_id: LOCAL_CLIENT_ID,
    });

    expect([...reached].sort()).toEqual(Object.keys(MODEL_STORAGE_RULES).sort());
    expect(server.logLines.filter((line) => line.msg === "OAuth server error")).toEqual([]);
  });
});

describe("secrets", () => {
  it("keeps the password, tokens, codes, cookies and keys out of every log line and the console", async () => {
    const consoleLines = captureConsole();
    const server = await start({ dynamicRegistration: true, withBearer: true });
    const client = registeringClient();
    const wrong = await typeWrongPasswords(server, ["first-wrong-password", "second-wrong-pass"]);
    const { browser, result } = await sdkSignIn(server, client, "observe");
    await callToolAs(server.mcpUrl, client, WORKTREE_LIST_TOOL);

    const secrets = [
      ...[FAKE_OPERATOR_PASSWORD, FAKE_BEARER_TOKEN, ...wrong.passwords],
      requiredValue(result.callback?.searchParams.get("code")),
      ...client.savedTokens.flatMap((tokens) => [
        tokens.access_token,
        requiredValue(tokens.refresh_token),
      ]),
      ...[...browser.seenCookieValues(), ...wrong.browser.seenCookieValues()],
      ...keyStrings(server.directory),
    ];
    const written = JSON.stringify([server.logLines, consoleLines]);

    expect(wrong.statuses).toEqual([401, 401]);
    expect(client.savedTokens).not.toHaveLength(0);
    expect(secrets.filter((secret) => written.includes(secret))).toEqual([]);
    expect(consoleLines).toEqual([]);
  });
});

/** Records every console call made during the test, and keeps them off the terminal. */
function captureConsole(): unknown[][] {
  const lines: unknown[][] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args);
    });
  }
  return lines;
}

/** Types each wrong password on the page of one new authorization. */
async function typeWrongPasswords(server: OAuthTestServer, passwords: readonly string[]) {
  const browser = new OAuthBrowser(server.origin);
  const { page } = await browser.open(authorizationUrl(server.origin, pkcePair()));
  const form = parseForm(page?.html ?? "");
  const statuses: number[] = [];
  for (const password of passwords) {
    if (form !== undefined) {
      statuses.push((await browser.submit(form, { password, tier: "observe" })).status);
    }
  }
  return { browser, passwords, statuses };
}

/** A value the flow must have produced. */
function requiredValue(value: string | null | undefined): string {
  if (value === null || value === undefined || value.length === 0) {
    throw new Error("The flow did not produce a value it should have");
  }
  return value;
}

/** Every key string of the key file long enough to be secret. */
function keyStrings(directory: string): string[] {
  const keys = JSON.parse(readFileSync(join(directory, "keys.json"), "utf8")) as unknown;
  return collectStrings(keys).filter((value) => value.length >= MIN_SECRET_LENGTH);
}

/** Every string inside a JSON value. */
function collectStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.values(value).flatMap(collectStrings);
}

describe("the hosted callback", () => {
  it("returns a hosted client's approval to its hosted callback", async () => {
    const server = await start();
    const params = {
      client_id: HOSTED_CLIENT_ID,
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    };

    const browser = new OAuthBrowser(server.origin);
    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
      params,
    });

    expect(result.callback?.origin).toBe("https://claude.ai");
    expect(result.tokens?.scope).toBe("orca:observe");
  });

  it("signs in and refreshes a client that prefers a signed JWT but also offers none", async () => {
    const server = await start();
    const params = {
      client_id: JWT_PREFERRING_CLIENT_ID,
      redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
    };

    const browser = new OAuthBrowser(server.origin);
    const result = await signInManually(server.origin, browser, {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
      params,
    });
    const refreshToken = result.tokens?.refresh_token ?? "";
    const refreshed = await refreshTokens(server.origin, refreshToken, JWT_PREFERRING_CLIENT_ID);

    expect(result.callback?.origin).toBe("https://chatgpt.com");
    expect(result.tokens?.scope).toBe("orca:observe");
    expect(refreshed.status).toBe(200);
  });
});

describe("registration", () => {
  /** Registers a client from an address a trusted proxy forwards; returns the response. */
  function registerFrom(server: OAuthTestServer, address: string): Promise<Response> {
    return fetch(`${server.origin}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": address },
      body: JSON.stringify({
        redirect_uris: [LOCAL_REDIRECT_URI],
        token_endpoint_auth_method: "none",
      }),
    });
  }

  it("is refused past its server-wide ceiling until the window ends, from any address", async () => {
    let time = Date.now();
    const server = await start({
      dynamicRegistration: true,
      now: () => time,
      trustedProxies: LOOPBACK_PROXY,
    });
    const statuses: number[] = [];

    for (let count = 0; count <= MAX_NEW_REGISTRATIONS_PER_MINUTE; count += 1) {
      statuses.push((await registerFrom(server, `198.51.100.${count}`)).status);
    }
    const refused = await registerFrom(server, "192.0.2.20");
    time += CEILING_WINDOW_MS;
    const afterWindow = await registerFrom(server, "192.0.2.20");

    expect(statuses.slice(0, -1).every((status) => status === 201)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    expect(((await refused.json()) as { error_description: string }).error_description).toContain(
      "on this server",
    );
    expect(afterWindow.status).toBe(201);
  });

  it("is refused past one address's own ceiling, taking nothing from the others", async () => {
    const time = Date.now();
    const server = await start({
      dynamicRegistration: true,
      now: () => time,
      trustedProxies: LOOPBACK_PROXY,
    });
    const statuses: number[] = [];

    for (let count = 0; count <= MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE; count += 1) {
      statuses.push((await registerFrom(server, "203.0.113.7")).status);
    }
    const refused = await registerFrom(server, "203.0.113.7");
    const other = await registerFrom(server, "192.0.2.20");

    expect(statuses.at(-1)).toBe(429);
    expect(((await refused.json()) as { error_description: string }).error_description).toContain(
      "from your address",
    );
    expect(other.status).toBe(201);
  });
});

describe("createOAuthServer", () => {
  it("refuses keys without a cookie key", async () => {
    const store = openTemporaryOAuthStore();
    const keys = await loadOrCreateOAuthKeys(join(store.directory, "keys.json"));

    const create = () =>
      createOAuthServer({
        publicUrl: "https://orca.example.com",
        serverTier: "full",
        database: store.database,
        keys: { ...keys, cookieKeys: [] },
        operatorPassword: FAKE_OPERATOR_PASSWORD,
        clientMetadataHosts: [],
        dynamicRegistration: false,
        logger: pino({ enabled: false }),
      });

    expect(create).toThrow("The OAuth keys hold no cookie key");
    store.remove();
  });
});

describe("reportLibraryEvents", () => {
  it("logs failures, revocations and refusals through the logger", () => {
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "info" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const library = new EventEmitter();
    reportLibraryEvents(library, logger);

    library.emit("error", new Error("koa failure"));
    library.emit("server_error", {}, new Error("library failure"));
    library.emit("grant.revoked", {}, "grant-1");
    library.emit(
      "grant.error",
      {},
      { error: "invalid_grant", error_description: "grant request is invalid" },
    );

    expect(lines.map((line) => [line.msg, line.level])).toEqual([
      ["OAuth request failed", 50],
      ["OAuth server error", 50],
      ["OAuth grant revoked", 40],
      ["OAuth request refused", 30],
    ]);
    expect(lines[3]).toMatchObject({ event: "grant.error", error: "invalid_grant" });
  });
});
