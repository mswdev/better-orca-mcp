import type { Logger } from "pino";
import { createAuthenticators } from "./auth/authenticators.js";
import { type OAuthService, openOAuthService } from "./auth/oauth/web/provider/oauth-service.js";
import { SurfaceBackendRouter } from "./backend/backend-router.js";
import { createOrcaAccess, type OrcaAccess } from "./backend/orca-access.js";
import { getClassificationLookup } from "./catalog/classification-lookup.js";
import { isOperatorCommand, runOperatorCommand } from "./cli/operator-commands.js";
import { createOperatorDependencies } from "./cli/operator-wiring.js";
import { type DataLayout, ensureDataLayout } from "./config/data-layout.js";
import { type Env, loadEnv, loadOperatorEnv } from "./config/env.js";
import { findExposedSecretFiles } from "./config/secrets.js";
import { EventJournal } from "./events/event-journal.js";
import { journalSettingsFrom } from "./events/journal-types.js";
import { createLogger } from "./logging.js";
import { AllowedTargetRegistry } from "./policy/access/allowed-target-registry.js";
import { type AuditLog, createAuditLog } from "./policy/audit/audit-log.js";
import {
  createPolicyConfig,
  isTargetAllowed,
  type PolicyConfig,
} from "./policy/engine/policy-config.js";
import { AuditedPolicyGate } from "./policy/engine/policy-gate.js";
import type { PolicyGate } from "./policy/gate.js";
import { redactText, registerSecretValues } from "./redaction.js";
import { type ResourceChangePublisher, startLiveResourceUpdates } from "./resources/registry.js";
import { buildServer, type CallerServerFactory, type ServerDependencies } from "./server.js";
import { resolveAllowedHosts } from "./transport/http/host-allow-list.js";
import { startHttpTransport } from "./transport/http/http-transport.js";
import { HttpRouteTable } from "./transport/http/route-registry.js";
import { installShutdownHandlers, type TransportHandle } from "./transport/lifecycle.js";
import type { HttpRoute } from "./transport/routes.js";
import { createServerEvents, type ServerEvents } from "./transport/server-events.js";
import { startStdioTransport } from "./transport/stdio.js";
import { SERVER_VERSION } from "./version.js";

const VERSION_FLAGS = new Set(["--version", "-v"]);
const EXIT_FAILURE = 1;
const READY_MESSAGE = "better-orca-mcp ready";

/** What every transport needs from the composition root. */
interface Composition {
  readonly env: Env;
  readonly logger: Logger;
  /** The data directory's layout, when `ORCA_MCP_DATA_DIR` is set; OAuth keeps its store there. */
  readonly dataLayout: DataLayout | undefined;
  readonly events: ServerEvents;
  readonly createServer: CallerServerFactory;
  /** Finishes what the composition opened (the audit log), after the transport has closed. */
  readonly close: () => Promise<void>;
}

/** What `compose` builds; the entry point adds the data layout beside it. */
type Composed = Omit<Composition, "dataLayout">;

/**
 * Process entry point: prints the version on `--version`; otherwise loads the configuration,
 * starts the transport `MCP_TRANSPORT` names, and stops cleanly on `SIGTERM` or `SIGINT`.
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.some((argument) => VERSION_FLAGS.has(argument))) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  // Operator commands (`pair`, `doctor`, `grants`, `oauth`) are dispatched here, before the
  // server's configuration is loaded and before any transport starts: they need no transport or
  // authentication settings.
  if (isOperatorCommand(argv)) {
    process.exitCode = await runOperatorCommand(
      argv,
      createOperatorDependencies(loadOperatorEnv()),
    );
    return;
  }
  const env = loadEnv();
  // loadEnv refuses a token or password shorter than the registry's floor (a test keeps the
  // minimums at or above it), so neither is ever left unregistered.
  registerSecretValues([env.MCP_HTTP_BEARER_TOKEN, env.MCP_OAUTH_OPERATOR_PASSWORD]);
  const logger = createLogger(env.LOG_LEVEL);
  installProcessGuards(logger);
  warnAboutExposedSecretFiles(logger);
  const dataLayout =
    env.ORCA_MCP_DATA_DIR === undefined ? undefined : await ensureDataLayout(env.ORCA_MCP_DATA_DIR);
  // Everything is built before a transport starts: an invalid ORCA_MCP_TARGETS or ORCA_MCP_DENY
  // stops the process here, with a message naming the entry, before any client can connect.
  await serve({ ...compose(env, logger, dataLayout), dataLayout });
}

/** A started transport and the fields its ready line carries. */
interface StartedTransport {
  readonly handle: TransportHandle;
  readonly readyFields: Record<string, unknown>;
}

/**
 * Starts the transport `MCP_TRANSPORT` names, installs the shutdown handlers, and only then logs
 * the ready line. A supervisor may send `SIGTERM` as soon as it reads "ready"; a signal that came
 * before the handlers were in place would end the process at once, without closing the transport
 * or the audit log.
 */
async function serve(composition: Composition): Promise<void> {
  const { env, logger } = composition;
  const started =
    env.MCP_TRANSPORT === "http" ? await startHttp(composition) : startStdio(composition);
  installShutdownHandlers(closingAlso(started.handle, composition.close), logger);
  logger.info(started.readyFields, READY_MESSAGE);
}

/**
 * Builds what every server instance shares, once per process: the Orca access (the CLI backend
 * for `cli:` operations, the native backend for `rpc:` ones), the policy gate with its audit log,
 * the target registry tools see, the event bus and the per-caller server factory. Building a server
 * instance (once per HTTP request) only registers tools on it.
 */
function compose(env: Env, logger: Logger, dataLayout: DataLayout | undefined): Composed {
  const policyConfig = createPolicyConfig(env);
  const access = createOrcaAccess(env);
  const audit = createAuditLog({ logger, ...(dataLayout === undefined ? {} : { dataLayout }) });
  const gate = createGate(policyConfig, access, audit);
  // Tools, resources and prompts see only the targets the operator allows (ORCA_MCP_TARGETS).
  const targets = new AllowedTargetRegistry(access.registry, (name) =>
    isTargetAllowed(policyConfig, name),
  );
  const events = createServerEvents(logger);
  const live = startLiveEvents({ env, logger, gate, publisher: events.publisher });
  const { journal } = live;
  const dependencies: ServerDependencies = {
    env,
    logger,
    changes: events.publisher,
    gate,
    targets,
    journal,
  };
  return {
    env,
    logger,
    events,
    createServer: (caller) => buildServer(dependencies, caller),
    close: () => closeInOrder({ live, access, audit }),
  };
}

/**
 * The one policy gate: it classifies by the catalog, decides by the operator's policy, routes
 * `cli:` operations to the CLI backend and `rpc:` ones to the native backend, and audits each.
 */
function createGate(config: PolicyConfig, access: OrcaAccess, audit: AuditLog): AuditedPolicyGate {
  return new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config,
    router: new SurfaceBackendRouter({ cli: access.backend, rpc: access.native }),
    audit,
  });
}

/** What the live-event journal is built from. */
interface LiveEventParts {
  readonly env: Env;
  readonly logger: Logger;
  readonly gate: PolicyGate;
  readonly publisher: ResourceChangePublisher;
}

/** The process's live-event journal, and how to stop telling clients its resources changed. */
interface LiveEvents {
  readonly journal: EventJournal;
  readonly stopUpdates: () => void;
}

/**
 * Creates the process's one live-event journal, which watches nothing until a read names a
 * target, and starts telling listening clients when its live resources change.
 */
function startLiveEvents(parts: LiveEventParts): LiveEvents {
  const journal = new EventJournal({
    gate: parts.gate,
    mode: parts.env.MCP_TRANSPORT,
    settings: journalSettingsFrom(parts.env),
    logger: parts.logger,
  });
  const stopUpdates = startLiveResourceUpdates({ journal, publisher: parts.publisher });
  return { journal, stopUpdates };
}

/** What the composition closes, in the order it closes them. */
interface Closables {
  readonly live: LiveEvents;
  readonly access: OrcaAccess;
  readonly audit: AuditLog;
}

/**
 * Ends the journal's subscriptions (each recording its end in the audit log), then the native
 * backend's, then closes the audit log, even when an earlier step failed: nothing reaches Orca
 * once the audit log has closed.
 */
async function closeInOrder(closables: Closables): Promise<void> {
  closables.live.stopUpdates();
  try {
    await closables.live.journal.close();
    await closables.access.native.closeAll();
  } finally {
    await closables.audit.close();
  }
}

/** The transport's handle, also closing what the composition opened once the transport is closed. */
function closingAlso(transport: TransportHandle, close: () => Promise<void>): TransportHandle {
  return {
    close: async () => {
      try {
        await transport.close();
      } finally {
        await close();
      }
    },
  };
}

/**
 * Starts Streamable HTTP, with the OAuth server mounted when `MCP_OAUTH_ENABLED=true`; the caller
 * logs the ready line once the shutdown handlers are in place. Closing stops the transport first,
 * then the OAuth sweep and store.
 */
async function startHttp(composition: Composition): Promise<StartedTransport> {
  const { env, logger, events, createServer } = composition;
  const oauth = await openOAuthIfEnabled(composition);
  const allowedHosts = resolveAllowedHosts({
    allowedHosts: env.MCP_HTTP_ALLOWED_HOSTS,
    publicUrl: env.MCP_PUBLIC_URL,
  });
  const handle = await startHttpTransport({
    host: env.MCP_HTTP_HOST,
    port: env.MCP_HTTP_PORT,
    allowedHosts,
    authenticators: createAuthenticators(env, logger, oauth?.authenticator),
    routes: routeTableWith(oauth?.routes ?? []),
    bus: events.bus,
    serverTier: env.ORCA_MCP_TIER,
    createServer,
    logger,
  });
  const address = `${env.MCP_HTTP_HOST}:${handle.port}`;
  return {
    handle: oauth === undefined ? handle : closingAlso(handle, async () => oauth.close()),
    readyFields: {
      transport: "http",
      address,
      allowedHosts,
      tier: env.ORCA_MCP_TIER,
      oauth: oauth !== undefined,
    },
  };
}

/** Opens the OAuth server when `MCP_OAUTH_ENABLED=true`, with its store in the data directory. */
async function openOAuthIfEnabled(composition: Composition): Promise<OAuthService | undefined> {
  const { env, logger, dataLayout } = composition;
  if (!env.MCP_OAUTH_ENABLED) {
    return undefined;
  }
  if (dataLayout === undefined) {
    throw new Error("MCP_OAUTH_ENABLED=true needs ORCA_MCP_DATA_DIR");
  }
  return await openOAuthService({ env, dataLayout, logger });
}

/** A route table holding the given routes. */
function routeTableWith(routes: readonly HttpRoute[]): HttpRouteTable {
  const table = new HttpRouteTable();
  for (const route of routes) {
    table.register(route);
  }
  return table;
}

/** Starts stdio; the caller logs the ready line (to stderr, like every log line). */
function startStdio(composition: Composition): StartedTransport {
  const { env, logger, events, createServer } = composition;
  if (env.MCP_OAUTH_ENABLED) {
    logger.warn(
      "MCP_OAUTH_ENABLED=true is ignored: OAuth protects the HTTP transport, and MCP_TRANSPORT=stdio",
    );
  }
  const handle = startStdioTransport({
    serverTier: env.ORCA_MCP_TIER,
    createServer,
    bus: events.bus,
    logger,
  });
  return { handle, readyFields: { transport: "stdio", tier: env.ORCA_MCP_TIER } };
}

/** Warns, naming the setting, about each secret file that other users may open. */
function warnAboutExposedSecretFiles(logger: Logger): void {
  for (const warning of findExposedSecretFiles(process.env)) {
    logger.warn(warning);
  }
}

/** Logs failures that escape every handler; an uncaught exception still ends the process. */
function installProcessGuards(logger: Logger): void {
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection");
  });
  process.on("uncaughtException", (error) => {
    logger.fatal({ err: error }, "Uncaught exception");
    process.exit(EXIT_FAILURE);
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Fatal: ${redactText(message)}\n`);
  process.exit(EXIT_FAILURE);
});
