import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { AdapterFactory } from "oidc-provider";
import { type Logger, pino } from "pino";
import { BearerAuthenticator } from "../../auth/bearer.js";
import { createModelAdapterFactory } from "../../auth/oauth/model-adapter.js";
import { openOAuthDatabase } from "../../auth/oauth/oauth-database.js";
import { loadOrCreateOAuthKeys } from "../../auth/oauth/oauth-keys.js";
import { createOAuthServer, type OAuthServer } from "../../auth/oauth/web/provider/oauth-server.js";
import { loadEnv } from "../../config/env.js";
import type { TrustedProxyRange } from "../../config/trusted-proxies.js";
import type { Tier } from "../../policy/tier.js";
import { buildServer } from "../../server.js";
import type { AuthenticationResult, RequestAuthenticator } from "../../transport/authenticator.js";
import { startHttpTransport } from "../../transport/http/http-transport.js";
import { HttpRouteTable } from "../../transport/http/route-registry.js";
import { createServerEvents } from "../../transport/server-events.js";
import {
  FakePolicyGate,
  FakeTargetRegistry,
  loadAnswerFixture,
  pairedTarget,
  succeeded,
  WORKTREE_PS_FIXTURE,
} from "../gate/gate-fakes.js";
import { CLIENT_METADATA_HOST, ClientMetadataDocuments } from "./client-metadata-documents.js";

/**
 * TEST SUPPORT ONLY: the real HTTP transport on loopback with the OAuth server mounted, as the
 * entry point will mount it, and the real MCP server behind it with a fake policy gate that
 * records each call's caller. Everything uses fake secrets and a temporary data directory.
 */

/** An obviously fake operator password. */
export const FAKE_OPERATOR_PASSWORD = "fake-operator-password-for-tests";
/** An obviously fake static bearer token. */
export const FAKE_BEARER_TOKEN = "fake-static-bearer-token-for-tests-0123456789";

/** How to start the server. */
export interface OAuthTestServerOptions {
  /** The server tier; `full` by default. */
  readonly serverTier?: Tier;
  /** Whether clients may register themselves; off by default. */
  readonly dynamicRegistration?: boolean;
  /** Whether a static bearer token also works, after OAuth in the chain. */
  readonly withBearer?: boolean;
  /** A data directory to reuse, for restart tests; a new one by default. */
  readonly directory?: string;
  /** The clock, in milliseconds since the epoch. */
  readonly now?: () => number;
  /** Redirect URIs allowed besides the defaults. */
  readonly redirectUris?: readonly string[];
  /** The port to listen on; a free one by default. A restart test reuses the last one. */
  readonly port?: number;
  /** Fetch metadata documents with the global `fetch`, as the server does, not the fixtures. */
  readonly realFetch?: boolean;
  /** Wraps the storage adapter, to watch which models the library reaches. */
  readonly wrapAdapter?: (adapter: AdapterFactory) => AdapterFactory;
  /**
   * Proxies whose `X-Forwarded-For` is believed. Every test request comes from 127.0.0.1, so
   * trusting it lets a test send each browser's requests from an address of its own.
   */
  readonly trustedProxies?: readonly TrustedProxyRange[];
}

/** Trusts the test's own loopback address as a proxy, so `X-Forwarded-For` names the source. */
export const LOOPBACK_PROXY: readonly TrustedProxyRange[] = [
  { network: "127.0.0.1", prefix: 32, family: "ipv4" },
];

/** A running server. */
export interface OAuthTestServer {
  /** The port it listens on. */
  readonly port: number;
  /** The public origin, `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** `<origin>/mcp`. */
  readonly mcpUrl: URL;
  /** The data directory. */
  readonly directory: string;
  /** The OAuth database connection. */
  readonly database: DatabaseSync;
  /** The OAuth server as assembled. */
  readonly oauth: OAuthServer;
  /** The metadata documents served, and what was fetched. */
  readonly documents: ClientMetadataDocuments;
  /** The gate behind the MCP server: each call carries its caller. */
  readonly gate: FakePolicyGate;
  /** Every log line, parsed. */
  readonly logLines: Record<string, unknown>[];
  /** Stops the server; removes the data directory unless `keepDirectory`. */
  close(keepDirectory?: boolean): Promise<void>;
}

/**
 * Starts the server on a free loopback port.
 *
 * @param options - Tier, switches, data directory and clock.
 * @returns The running server.
 */
export async function startOAuthTestServer(
  options: OAuthTestServerOptions = {},
): Promise<OAuthTestServer> {
  const directory = options.directory ?? mkdtempSync(join(tmpdir(), "oauth-server-test-"));
  const logLines: Record<string, unknown>[] = [];
  const logger = pino(
    { level: "trace" },
    { write: (line: string) => logLines.push(JSON.parse(line)) },
  );
  const gate = new FakePolicyGate((call) =>
    succeeded(call, loadAnswerFixture(WORKTREE_PS_FIXTURE)),
  );
  const transport = await startTransport(options, logger, gate);
  const origin = `http://127.0.0.1:${transport.handle.port}`;
  const database = openOAuthDatabase(join(directory, "oauth.sqlite"));
  const documents = new ClientMetadataDocuments();
  const mount = { origin, directory, database, documents, logger };
  const oauth = createOAuthServer(await oauthServerOptions(options, mount));
  for (const route of oauth.routes) {
    transport.routes.register(route);
  }
  transport.late.target = oauth.authenticator;
  const close = closer(transport.handle, database, directory);
  const { port } = transport.handle;
  const mcpUrl = new URL(`${origin}/mcp`);
  return { port, origin, mcpUrl, directory, database, oauth, documents, gate, logLines, close };
}

/** Stops the transport and the database, and removes the data directory unless kept. */
function closer(handle: { close(): Promise<void> }, database: DatabaseSync, directory: string) {
  return async (keepDirectory = false): Promise<void> => {
    await handle.close();
    database.close();
    if (!keepDirectory) {
      rmSync(directory, { recursive: true, force: true });
    }
  };
}

/** The transport, started before the OAuth server, whose issuer needs the port. */
async function startTransport(
  options: OAuthTestServerOptions,
  logger: Logger,
  gate: FakePolicyGate,
) {
  const serverTier = options.serverTier ?? "full";
  const late = new LateAuthenticator();
  const routes = new HttpRouteTable();
  const bearer =
    options.withBearer === true ? [new BearerAuthenticator(FAKE_BEARER_TOKEN, serverTier)] : [];
  const handle = await startHttpTransport({
    host: "127.0.0.1",
    port: options.port ?? 0,
    allowedHosts: ["127.0.0.1"],
    authenticators: [late, ...bearer],
    routes,
    serverTier,
    logger,
    ...mcpServer(logger, gate),
  });
  return { handle, late, routes };
}

/** What the OAuth server is mounted with. */
interface OAuthMount {
  readonly origin: string;
  readonly directory: string;
  readonly database: DatabaseSync;
  readonly documents: ClientMetadataDocuments;
  readonly logger: Logger;
}

/** The OAuth server's options: fake secrets, the fixture documents, and the test's switches. */
async function oauthServerOptions(options: OAuthTestServerOptions, mount: OAuthMount) {
  const { database, now } = { database: mount.database, now: options.now };
  const adapter = options.wrapAdapter?.(createModelAdapterFactory({ database, now }));
  return {
    publicUrl: mount.origin,
    serverTier: options.serverTier ?? "full",
    database,
    keys: await loadOrCreateOAuthKeys(join(mount.directory, "keys.json")),
    operatorPassword: FAKE_OPERATOR_PASSWORD,
    clientMetadataHosts: [CLIENT_METADATA_HOST],
    dynamicRegistration: options.dynamicRegistration ?? false,
    logger: mount.logger,
    ...(options.redirectUris === undefined ? {} : { redirectUris: options.redirectUris }),
    ...(options.trustedProxies === undefined ? {} : { trustedProxies: options.trustedProxies }),
    ...(options.realFetch === true ? {} : { fetch: mount.documents.fetch }),
    ...(now === undefined ? {} : { now }),
    ...(adapter === undefined ? {} : { adapter }),
  };
}

/** The event bus and the real MCP server, with the fake gate and one paired target. */
function mcpServer(logger: Logger, gate: FakePolicyGate) {
  const events = createServerEvents(logger);
  const targets = new FakeTargetRegistry([pairedTarget("alpha")]);
  const dependencies = {
    env: loadEnv({ variables: {} }),
    logger,
    changes: events.publisher,
    gate,
    targets,
  };
  return {
    bus: events.bus,
    createServer: (caller: Parameters<typeof buildServer>[1]) => buildServer(dependencies, caller),
  };
}

/**
 * The OAuth authenticator, known only once the port is: the transport needs its chain at start,
 * and the issuer is built from the port.
 */
class LateAuthenticator implements RequestAuthenticator {
  /** The authenticator to ask. */
  target?: RequestAuthenticator;

  async authenticate(request: IncomingMessage): Promise<AuthenticationResult> {
    if (this.target === undefined) {
      throw new Error("The OAuth server is not mounted yet");
    }
    return await this.target.authenticate(request);
  }
}
