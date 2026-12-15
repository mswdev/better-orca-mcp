import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeServerCounter, writeSourceCounter } from "../auth/oauth/login-state.js";
import { createModelAdapterFactory } from "../auth/oauth/model-adapter.js";
import { openOAuthDatabase } from "../auth/oauth/oauth-database.js";
import {
  MAX_FAILED_LOGINS_PER_SERVER,
  MAX_FAILED_LOGINS_PER_SOURCE,
  OperatorLogin,
  SOURCE_LOCKOUT_MS,
} from "../auth/oauth/web/operator-login.js";
import { OAuthBrowser } from "../test-support/oauth/oauth-browser.js";
import { listTools, refreshTokens, signInManually } from "../test-support/oauth/oauth-requests.js";
import {
  FAKE_OPERATOR_PASSWORD,
  type OAuthTestServer,
  startOAuthTestServer,
} from "../test-support/oauth/oauth-test-server.js";
import {
  openTemporaryOAuthStore,
  type TemporaryOAuthStore,
} from "../test-support/oauth-storage.js";
import { fakeOperatorSetup } from "../test-support/operator-fakes.js";
import { openExistingOAuthStore } from "./oauth-commands.js";
import { runOperatorCommand } from "./operator-commands.js";
import { EXIT_FAILURE, EXIT_SUCCESS, EXIT_USAGE } from "./operator-context.js";

const ONE_DAY_S = 86_400;
const ONE_MINUTE_S = 60;
const RESOURCE = "https://orca.example.com/mcp";
const CLIENT_ID = "https://client.example.com/oauth/client.json";
const WRONG_PASSWORD = "not-the-operator-password";
const STRANGER = "203.0.113.7";
const OTHER_STRANGER = "2001:db8:0:7::/64";
const OPERATOR = "198.51.100.20";
/** A grant id that looks like a typed secret, so a test can show it is never printed back. */
const UNKNOWN_GRANT_ID = "unknown-grant-id-typed-by-the-operator";

let store: TemporaryOAuthStore;

beforeEach(() => {
  store = openTemporaryOAuthStore();
});

afterEach(() => {
  store.remove();
});

/** Stores a grant at a tier, with one live access token. */
async function storeGrant(grantId: string, tier: string, clientName?: string): Promise<void> {
  const adapterFor = createModelAdapterFactory({ database: store.database });
  const payload = { clientId: CLIENT_ID, resources: { [RESOURCE]: `orca:${tier} ` } };
  await adapterFor("Grant").upsert(grantId, payload, ONE_DAY_S);
  await adapterFor("AccessToken").upsert(
    `${grantId}-token`,
    { grantId, clientId: CLIENT_ID },
    ONE_MINUTE_S,
  );
  if (clientName !== undefined) {
    store.database
      .prepare("UPDATE oauth_record SET client_name = ? WHERE record_key = ?")
      .run(clientName, grantId);
  }
}

/** Runs an operator command against the temporary store. */
async function run(argv: string[], databasePath: string = store.databasePath) {
  const setup = fakeOperatorSetup({ oauthDatabasePath: databasePath });
  const exitCode = await runOperatorCommand(argv, setup.dependencies);
  return { exitCode, stdout: setup.stdout.text, stderr: setup.stderr.text };
}

describe("openExistingOAuthStore", () => {
  it("names ORCA_MCP_DATA_DIR when no data directory is configured", () => {
    expect(openExistingOAuthStore(undefined)).toEqual({
      problem: "Set ORCA_MCP_DATA_DIR to the server's data directory.",
    });
  });

  it("never creates a database where there is none", () => {
    const missing = join(store.directory, "elsewhere.sqlite");

    const opening = openExistingOAuthStore(missing);

    expect(opening).toEqual({ problem: expect.stringContaining("No OAuth database") });
    expect(existsSync(missing)).toBe(false);
  });
});

describe("grants list", () => {
  it("lists each grant's id, tier, live tokens, creation time, client name and client id", async () => {
    await storeGrant("grant-a", "message", "Local client");

    const { exitCode, stdout } = await run(["grants", "list"]);

    const [header, line] = stdout.trimEnd().split("\n");
    const fields = line?.split("\t") ?? [];
    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(header).toBe("GRANT\tTIER\tLIVE TOKENS\tCREATED\tCLIENT NAME\tCLIENT ID");
    expect(fields).toEqual([
      "grant-a",
      "message",
      "1",
      expect.any(String),
      "Local client",
      CLIENT_ID,
    ]);
    expect(Number.isNaN(Date.parse(fields[3] ?? ""))).toBe(false);
  });

  it("says so when there are no grants, and marks a grant with no name or tier", async () => {
    const empty = await run(["grants", "list"]);
    await storeGrant("grant-b", "unknown");

    const { stdout } = await run(["grants", "list"]);

    expect(empty.stdout).toBe("No grants.\n");
    expect(stdout).toContain("grant-b\t(none)\t1\t");
    expect(stdout).toContain("\t(no name)\t");
  });

  it("prints JSON with the same fields", async () => {
    await storeGrant("grant-a", "observe", "Local client");

    const { stdout } = await run(["grants", "list", "--json"]);

    expect(JSON.parse(stdout)).toEqual({
      grants: [
        {
          grantId: "grant-a",
          clientId: CLIENT_ID,
          clientName: "Local client",
          tier: "observe",
          createdAt: expect.any(String),
          expiresAt: expect.any(String),
          liveTokenCount: 1,
        },
      ],
    });
  });

  it("leaves out the expiry of a grant that does not expire", async () => {
    const adapterFor = createModelAdapterFactory({ database: store.database });
    await adapterFor("Grant").upsert("forever", { clientId: CLIENT_ID });

    const { stdout } = await run(["grants", "list", "--json"]);

    expect(JSON.parse(stdout).grants[0]).not.toHaveProperty("expiresAt");
  });

  it("escapes control characters a stored id carries, in text and in JSON", async () => {
    await storeGrant("grant\u001b[2Jcleared\u0085", "observe");

    const text = (await run(["grants", "list"])).stdout;
    const json = (await run(["grants", "list", "--json"])).stdout;

    expect(text).not.toMatch(/\p{Cc}(?<![\t\n])/u);
    expect(text).toContain("grant\\u001b[2Jcleared\\u0085");
    expect(json).not.toMatch(/\p{Cc}(?<!\n)/u);
    expect(JSON.parse(json).grants[0].grantId).toBe("grant\u001b[2Jcleared\u0085");
  });

  it("never prints a token", async () => {
    await storeGrant("grant-a", "observe");

    const { stdout } = await run(["grants", "list", "--json"]);

    expect(stdout).not.toContain("grant-a-token");
  });

  it("fails with the reason when the database is missing", async () => {
    const { exitCode, stderr } = await run(["grants", "list"], join(store.directory, "none"));

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(stderr).toContain("ORCA_MCP_DATA_DIR");
  });
});

describe("grants revoke", () => {
  it("revokes one grant and leaves the others", async () => {
    await storeGrant("grant-a", "observe");
    await storeGrant("grant-b", "full");

    const { exitCode, stdout } = await run(["grants", "revoke", "grant-a"]);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(stdout).toBe("Revoked the grant and its tokens.\n");
    expect((await run(["grants", "list"])).stdout).not.toContain("grant-a");
    expect((await run(["grants", "list"])).stdout).toContain("grant-b");
  });

  it("revokes every grant with --all", async () => {
    await storeGrant("grant-a", "observe");
    await storeGrant("grant-b", "full");

    const both = await run(["grants", "revoke", "--all"]);
    const none = await run(["grants", "revoke", "--all"]);
    await storeGrant("grant-c", "full");
    const one = await run(["grants", "revoke", "--all"]);

    expect(both.stdout).toBe("Revoked 2 grants.\n");
    expect(none.stdout).toBe("Revoked 0 grants.\n");
    expect(one.stdout).toBe("Revoked 1 grant.\n");
  });

  it("takes an id that begins with a dash as an id, since the library's ids may", async () => {
    await storeGrant("-dash-grant", "observe");

    const { exitCode } = await run(["grants", "revoke", "-dash-grant"]);

    expect(exitCode).toBe(EXIT_SUCCESS);
    expect((await run(["grants", "list"])).stdout).toBe("No grants.\n");
  });

  it("fails for an unknown id without printing it back", async () => {
    const { exitCode, stdout, stderr } = await run(["grants", "revoke", UNKNOWN_GRANT_ID]);

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(stderr).toBe("No grant has that id; see `grants list`.\n");
    expect(`${stdout}${stderr}`).not.toContain(UNKNOWN_GRANT_ID);
  });

  it.each([
    ["nothing", []],
    ["two ids", ["grant-a", "grant-b"]],
    ["an empty id", [""]],
  ])("refuses %s as a usage error", async (_label, args) => {
    const { exitCode, stderr } = await run(["grants", "revoke", ...args]);

    expect(exitCode).toBe(EXIT_USAGE);
    expect(stderr).toContain("Usage:");
  });

  it("fails with the reason when the database is missing", async () => {
    const { exitCode, stderr } = await run(
      ["grants", "revoke", "--all"],
      join(store.directory, "x"),
    );

    expect(exitCode).toBe(EXIT_FAILURE);
    expect(stderr).toContain("No OAuth database");
  });
});

describe("grants revoke against a running server", () => {
  let server: OAuthTestServer;

  afterEach(async () => {
    await server.close();
  });

  it("refuses the grant's access token from the next request on, and its refresh token", async () => {
    server = await startOAuthTestServer();
    const { tokens } = await signInManually(server.origin, new OAuthBrowser(server.origin), {
      input: { password: FAKE_OPERATOR_PASSWORD, tier: "observe" },
    });
    const databasePath = join(server.directory, "oauth.sqlite");
    const listed = JSON.parse((await run(["grants", "list", "--json"], databasePath)).stdout);
    const before = await listTools(server.mcpUrl, tokens?.access_token);

    const revoked = await run(["grants", "revoke", listed.grants[0].grantId], databasePath);

    expect(before.status).toBe(200);
    expect(revoked.exitCode).toBe(EXIT_SUCCESS);
    expect((await listTools(server.mcpUrl, tokens?.access_token)).status).toBe(401);
    expect((await refreshTokens(server.origin, tokens?.refresh_token ?? "")).status).toBe(400);
  });
});

describe("oauth unlock", () => {
  /** The server's own connection and password check, open beside the command's. */
  let serverDatabase: DatabaseSync;
  let login: OperatorLogin;

  beforeEach(() => {
    serverDatabase = openOAuthDatabase(store.databasePath);
    login = new OperatorLogin({ database: serverDatabase, password: FAKE_OPERATOR_PASSWORD });
  });

  afterEach(() => {
    serverDatabase.close();
  });

  /** Wrong passwords from a source, in new sign-ins so that none ends first. */
  function wrongPasswords(source: string, count: number): void {
    for (let made = 0; made < count; made += 1) {
      const signIn = { id: `${source}-${made}`, expiresAt: Date.now() + ONE_DAY_S * 1000 };
      login.check({ password: WRONG_PASSWORD, source, signIn });
    }
  }

  /** The right password from a source, in a new sign-in. */
  function rightPassword(source: string) {
    const signIn = { id: `${source}-right`, expiresAt: Date.now() + ONE_DAY_S * 1000 };
    return login.check({ password: FAKE_OPERATOR_PASSWORD, source, signIn });
  }

  it("clears a source's lock while the server's connection stays open, and the right password works again", async () => {
    wrongPasswords(STRANGER, MAX_FAILED_LOGINS_PER_SOURCE);
    const lockedUntil = new Date(login.lockFor(STRANGER)?.lockedUntil ?? 0).toISOString();

    const { exitCode, stdout } = await run(["oauth", "unlock"]);

    expect(serverDatabase.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(exitCode).toBe(EXIT_SUCCESS);
    expect(stdout).toBe(
      `Sign-in from 1 source was locked, the last until ${lockedUntil}. Every lock is cleared. The counts of wrong passwords are reset.\n`,
    );
    expect(login.lockFor(STRANGER)).toBeUndefined();
    expect(rightPassword(STRANGER)).toEqual({ kind: "accepted" });
  });

  it("clears the server-wide lock and every source's, naming each", async () => {
    const lockedUntil = Date.now() + SOURCE_LOCKOUT_MS;
    writeServerCounter(serverDatabase, { failures: 0, lockedUntil });
    writeSourceCounter(serverDatabase, STRANGER, { failures: 0, lockedUntil: lockedUntil - 1 });
    writeSourceCounter(serverDatabase, OTHER_STRANGER, { failures: 0, lockedUntil });
    const until = new Date(lockedUntil).toISOString();

    const { stdout } = await run(["oauth", "unlock"]);

    expect(stdout).toBe(
      `Sign-in was locked for everyone until ${until}. Sign-in from 2 sources were locked, the last until ${until}. Every lock is cleared.\n`,
    );
    expect(login.lockFor(OPERATOR)).toBeUndefined();
    expect(rightPassword(OPERATOR)).toEqual({ kind: "accepted" });
  });

  it("says sign-in was not locked, and resets the counts of wrong passwords", async () => {
    wrongPasswords(STRANGER, 1);

    const { stdout } = await run(["oauth", "unlock"]);
    const again = await run(["oauth", "unlock"]);

    expect(stdout).toBe("Sign-in was not locked. The counts of wrong passwords are reset.\n");
    expect(again.stdout).toBe("Sign-in was not locked.\n");
  });

  it("resets a server-wide count that locked nothing", async () => {
    writeServerCounter(serverDatabase, {
      failures: MAX_FAILED_LOGINS_PER_SERVER - 1,
      windowStartedAt: Date.now(),
    });

    const { stdout } = await run(["oauth", "unlock"]);

    expect(stdout).toBe("Sign-in was not locked. The counts of wrong passwords are reset.\n");
  });

  it("does not report a lock that has already ended", async () => {
    const ended = Date.now() - SOURCE_LOCKOUT_MS;
    writeServerCounter(serverDatabase, { failures: 0, lockedUntil: ended });
    writeSourceCounter(serverDatabase, STRANGER, { failures: 0, lockedUntil: ended });

    const { stdout } = await run(["oauth", "unlock"]);

    expect(stdout).toBe("Sign-in was not locked.\n");
  });

  it("takes no arguments", async () => {
    const { exitCode } = await run(["oauth", "unlock", "--json"]);

    expect(exitCode).toBe(EXIT_USAGE);
  });

  it("fails with the reason when the database is missing", async () => {
    const missing = mkdtempSync(join(tmpdir(), "oauth-unlock-test-"));

    const { exitCode, stderr } = await run(["oauth", "unlock"], join(missing, "oauth.sqlite"));

    rmSync(missing, { recursive: true });
    expect(exitCode).toBe(EXIT_FAILURE);
    expect(stderr).toContain("MCP_OAUTH_ENABLED=true");
  });
});
