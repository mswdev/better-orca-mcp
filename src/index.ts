import type { Logger } from "pino";
import { createAuthenticators } from "./auth/authenticators.js";
import { isOperatorCommand, runOperatorCommand } from "./cli/operator-commands.js";
import { createOperatorDependencies } from "./cli/operator-wiring.js";
import { ensureDataLayout } from "./config/data-layout.js";
import { type Env, loadEnv, loadOperatorEnv } from "./config/env.js";
import { createLogger } from "./logging.js";
import { redactText, registerSecretValues } from "./redaction.js";
import { buildServer, type CallerServerFactory, type ServerDependencies } from "./server.js";
import { resolveAllowedHosts } from "./transport/http/host-allow-list.js";
import { startHttpTransport } from "./transport/http/http-transport.js";
import { HttpRouteTable } from "./transport/http/route-registry.js";
import { installShutdownHandlers, type TransportHandle } from "./transport/lifecycle.js";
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
  readonly events: ServerEvents;
  readonly createServer: CallerServerFactory;
}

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
  // Operator commands (`pair`, `doctor`) are dispatched here, before the server's configuration
  // is loaded and before any transport starts: they need no transport or authentication settings.
  if (isOperatorCommand(argv)) {
    process.exitCode = await runOperatorCommand(
      argv,
      createOperatorDependencies(loadOperatorEnv()),
    );
    return;
  }
  const env = loadEnv();
  registerSecretValues([env.MCP_HTTP_BEARER_TOKEN, env.MCP_OAUTH_OPERATOR_PASSWORD]);
  const logger = createLogger(env.LOG_LEVEL);
  installProcessGuards(logger);
  if (env.ORCA_MCP_DATA_DIR !== undefined) {
    await ensureDataLayout(env.ORCA_MCP_DATA_DIR);
  }
  const composition = compose(env, logger);
  const transport =
    env.MCP_TRANSPORT === "http" ? await startHttp(composition) : startStdio(composition);
  installShutdownHandlers(transport, logger);
}

/** Builds what both transports share: the event bus and the per-caller server factory. */
function compose(env: Env, logger: Logger): Composition {
  const events = createServerEvents(logger);
  const dependencies: ServerDependencies = {
    env,
    logger,
    changes: events.publisher,
    // The policy gate and the target registry are added here once they exist:
    // `gate: createPolicyGate(...)` and `targets: createTargetRegistry(...)`. Until both are
    // present the server offers no tools, resources or prompts.
  };
  return { env, logger, events, createServer: (caller) => buildServer(dependencies, caller) };
}

/** Starts Streamable HTTP and logs the ready line. */
async function startHttp(composition: Composition): Promise<TransportHandle> {
  const { env, logger, events, createServer } = composition;
  const allowedHosts = resolveAllowedHosts({
    allowedHosts: env.MCP_HTTP_ALLOWED_HOSTS,
    publicUrl: env.MCP_PUBLIC_URL,
  });
  const handle = await startHttpTransport({
    host: env.MCP_HTTP_HOST,
    port: env.MCP_HTTP_PORT,
    allowedHosts,
    authenticators: createAuthenticators(env, logger),
    routes: new HttpRouteTable(),
    bus: events.bus,
    serverTier: env.ORCA_MCP_TIER,
    createServer,
    logger,
  });
  const address = `${env.MCP_HTTP_HOST}:${handle.port}`;
  logger.info({ transport: "http", address, allowedHosts, tier: env.ORCA_MCP_TIER }, READY_MESSAGE);
  return handle;
}

/** Starts stdio and logs the ready line (to stderr, like every log line). */
function startStdio(composition: Composition): TransportHandle {
  const { env, logger, events, createServer } = composition;
  const handle = startStdioTransport({
    serverTier: env.ORCA_MCP_TIER,
    createServer,
    bus: events.bus,
    logger,
  });
  logger.info({ transport: "stdio", tier: env.ORCA_MCP_TIER }, READY_MESSAGE);
  return handle;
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
