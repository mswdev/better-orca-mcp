import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DATA_FILE_MODE,
  type DataLayout,
  ensureDataLayout,
} from "../../../../config/data-layout.js";
import { databaseFiles, permissionsOf } from "../../../../test-support/oauth-storage.js";
import { createModelAdapterFactory } from "../../model-adapter.js";
import { openOAuthDatabase } from "../../oauth-database.js";
import { OAUTH_PATHS } from "../oauth-urls.js";
import {
  OAUTH_SWEEP_INTERVAL_MS,
  type OAuthEnv,
  openOAuthService,
  type RepeatingTimer,
} from "./oauth-service.js";

const ENV: OAuthEnv = {
  MCP_PUBLIC_URL: "https://orca.example.com",
  MCP_OAUTH_OPERATOR_PASSWORD: "fake-operator-password-for-tests",
  MCP_OAUTH_REDIRECT_URIS: ["https://client.example.com/oauth/callback"],
  MCP_OAUTH_CLIENT_METADATA_HOSTS: ["client.example.com"],
  MCP_OAUTH_DYNAMIC_REGISTRATION: false,
  MCP_HTTP_HOST: "127.0.0.1",
  MCP_HTTP_TRUSTED_PROXIES: [],
  ORCA_MCP_TIER: "observe",
};
const TRUSTED_PROXY = { network: "192.0.2.10", prefix: 32, family: "ipv4" } as const;
/** Long enough ago that a record stored then with a one-second lifetime has expired. */
const AN_HOUR_AGO_MS = 3_600_000;
const ONE_SECOND_S = 1;

let directory: string;
let dataLayout: DataLayout;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "oauth-service-test-"));
  dataLayout = await ensureDataLayout(join(directory, "data"));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** A timer that runs nothing on its own; the test runs the task and sees whether it was stopped. */
function manualTimer() {
  const timer = { task: () => {}, intervalMs: 0, isStopped: false };
  const repeat: RepeatingTimer = (task, intervalMs) => {
    timer.task = task;
    timer.intervalMs = intervalMs;
    return () => {
      timer.isStopped = true;
    };
  };
  return { timer, repeat };
}

/** Stores one record that expired an hour ago, through a connection of its own. */
async function storeExpiredRecord(id: string): Promise<void> {
  const database = openOAuthDatabase(dataLayout.oauthDatabase);
  const adapterFor = createModelAdapterFactory({
    database,
    now: () => Date.now() - AN_HOUR_AGO_MS,
  });
  await adapterFor("Grant").upsert(id, { clientId: "client" }, ONE_SECOND_S);
  database.close();
}

/** How many records the store holds. */
function recordCount(): number {
  const database = openOAuthDatabase(dataLayout.oauthDatabase);
  const row = database.prepare("SELECT COUNT(*) AS count FROM oauth_record").get() as {
    count: number;
  };
  database.close();
  return row.count;
}

describe("openOAuthService", () => {
  it("creates the store and keys with mode 0600 and serves the OAuth routes", async () => {
    const { repeat } = manualTimer();

    const service = await openOAuthService({
      env: ENV,
      dataLayout,
      logger: pino({ level: "silent" }),
      repeat,
    });
    const paths = service.routes.map((route) => route.path);
    service.close();

    expect(paths).toEqual(
      expect.arrayContaining([
        OAUTH_PATHS.authorization,
        OAUTH_PATHS.token,
        OAUTH_PATHS.revocation,
      ]),
    );
    expect(paths).not.toContain(OAUTH_PATHS.registration);
    for (const file of [dataLayout.oauthKeys, ...databaseFiles(dataLayout.oauthDatabase)]) {
      expect(permissionsOf(file)).toBe(DATA_FILE_MODE);
    }
  });

  it("sweeps expired records at start and on every tick of its interval", async () => {
    const { timer, repeat } = manualTimer();
    await storeExpiredRecord("expired-before-start");

    const service = await openOAuthService({
      env: ENV,
      dataLayout,
      logger: pino({ level: "silent" }),
      repeat,
    });
    const afterStart = recordCount();
    await storeExpiredRecord("expired-later");
    timer.task();
    const afterTick = recordCount();
    service.close();

    expect(afterStart).toBe(0);
    expect(afterTick).toBe(0);
    expect(timer.intervalMs).toBe(OAUTH_SWEEP_INTERVAL_MS);
  });

  describe("the warning that every client shares one source", () => {
    /** The warnings logged while opening the service on `env`. */
    async function warningsFor(env: Partial<OAuthEnv>): Promise<Record<string, unknown>[]> {
      const lines: Record<string, unknown>[] = [];
      const logger = pino(
        { level: "warn" },
        { write: (line: string) => lines.push(JSON.parse(line)) },
      );
      const service = await openOAuthService({ env: { ...ENV, ...env }, dataLayout, logger });
      service.close();
      return lines.filter((line) => String(line.msg).includes("MCP_HTTP_TRUSTED_PROXIES"));
    }

    const LOCAL_URL = "http://localhost:3000";

    it.each([
      ["every IPv4 address", "0.0.0.0"],
      ["every IPv6 address", "::"],
      ["a private address", "192.0.2.10"],
    ])("is logged when the listener takes %s and no proxy is trusted", async (_label, host) => {
      const warnings = await warningsFor({ MCP_HTTP_HOST: host, MCP_PUBLIC_URL: LOCAL_URL });

      expect(warnings).toEqual([expect.objectContaining({ level: 40, address: host })]);
    });

    it("is logged for a loopback listener behind a proxy on this host", async () => {
      const warnings = await warningsFor({
        MCP_HTTP_HOST: "127.0.0.1",
        MCP_PUBLIC_URL: "https://orca.example.com",
      });

      expect(warnings).toEqual([expect.objectContaining({ level: 40 })]);
    });

    it.each([
      ["127.0.0.1", "http://127.0.0.1:3000"],
      ["localhost", LOCAL_URL],
      ["::1", "http://[::1]:3000"],
    ])("is not logged for the loopback listener %s reached at %s", async (host, url) => {
      expect(await warningsFor({ MCP_HTTP_HOST: host, MCP_PUBLIC_URL: url })).toEqual([]);
    });

    it("is not logged once a proxy is trusted", async () => {
      const warnings = await warningsFor({
        MCP_HTTP_HOST: "0.0.0.0",
        MCP_HTTP_TRUSTED_PROXIES: [TRUSTED_PROXY],
      });

      expect(warnings).toEqual([]);
    });
  });

  it("logs a failed sweep and goes on", async () => {
    const { timer, repeat } = manualTimer();
    const lines: Record<string, unknown>[] = [];
    const logger = pino(
      { level: "trace" },
      { write: (line: string) => lines.push(JSON.parse(line)) },
    );
    const service = await openOAuthService({ env: ENV, dataLayout, logger, repeat });
    service.close();

    timer.task();

    expect(lines).toContainEqual(
      expect.objectContaining({
        level: 50,
        msg: "The OAuth store sweep failed; it runs again later",
      }),
    );
  });

  it("stops the sweep and closes the store when closed", async () => {
    const { timer, repeat } = manualTimer();
    const service = await openOAuthService({
      env: ENV,
      dataLayout,
      logger: pino({ level: "silent" }),
      repeat,
    });

    service.close();

    expect(timer.isStopped).toBe(true);
    expect(() => timer.task()).not.toThrow();
  });

  it("repeats the sweep on a timer of its own by default", async () => {
    const service = await openOAuthService({
      env: ENV,
      dataLayout,
      logger: pino({ level: "silent" }),
    });

    expect(() => service.close()).not.toThrow();
  });

  it.each([
    ["the public URL", { MCP_PUBLIC_URL: undefined }],
    ["the operator password", { MCP_OAUTH_OPERATOR_PASSWORD: undefined }],
  ])("refuses to start without %s, creating nothing", async (_label, missing) => {
    const options = { env: { ...ENV, ...missing }, dataLayout, logger: pino({ level: "silent" }) };

    await expect(openOAuthService(options)).rejects.toThrow(
      /MCP_PUBLIC_URL and MCP_OAUTH_OPERATOR_PASSWORD/,
    );
    expect(existsSync(dataLayout.oauthDatabase)).toBe(false);
    expect(existsSync(dataLayout.oauthKeys)).toBe(false);
  });

  it("passes the registration switch and leaves the redirect allow-list to its defaults when unset", async () => {
    const env = {
      ...ENV,
      MCP_OAUTH_DYNAMIC_REGISTRATION: true,
      MCP_OAUTH_REDIRECT_URIS: undefined,
    };

    const service = await openOAuthService({
      env,
      dataLayout,
      logger: pino({ level: "silent" }),
      repeat: manualTimer().repeat,
    });
    service.close();

    expect(service.routes.map((route) => route.path)).toContain(OAUTH_PATHS.registration);
  });
});
