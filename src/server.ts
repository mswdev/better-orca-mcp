import { format } from "node:util";
import {
  type McpRequestContext,
  McpServer,
  type SdkLogger,
  type ServerCapabilities,
} from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { Env } from "./config/env.js";
import type { EventJournal } from "./events/event-journal.js";
import type { TargetRegistry } from "./fleet/target-registry.js";
import type { AuthContext } from "./policy/auth-context.js";
import type { PolicyGate } from "./policy/gate.js";
import type { TransportMode } from "./policy/tier.js";
import { type PromptRegistration, registerPrompts } from "./prompts/registry.js";
import {
  type ResourceChangePublisher,
  type ResourceRegistration,
  registerResources,
} from "./resources/registry.js";
import { registerTools, type ToolRegistration } from "./tools/registry.js";
import { SERVER_VERSION } from "./version.js";

/** The server name MCP clients see. */
export const SERVER_NAME = "better-orca-mcp";

/** The protocol era one server instance serves: `modern` is `2026-07-28`, `legacy` is 2025. */
export type ProtocolEra = McpRequestContext["era"];

/** What the composition root supplies once per process. */
export interface ServerDependencies {
  /** The validated configuration. */
  readonly env: Env;
  /** The server's logger (stderr, redacted). */
  readonly logger: Logger;
  /** Announces resource changes to subscribed clients. */
  readonly changes: ResourceChangePublisher;
  /** The only path to Orca. Without it (and `targets`) the server offers no tools, resources or prompts. */
  readonly gate?: PolicyGate;
  /** The targets callers may name. Without it (and `gate`) the server offers no tools, resources or prompts. */
  readonly targets?: TargetRegistry;
  /** The live-event journal, one per process: `orca_events_since` and the live resources read it. */
  readonly journal?: EventJournal;
}

/** Who one server instance serves: built by the transport for each request or connection. */
export interface ServerCaller {
  /** The caller's context, as the transport established it. */
  readonly auth: AuthContext;
  /** How the caller reached this server. */
  readonly mode: TransportMode;
  /** The protocol era of the request or connection. */
  readonly era: ProtocolEra;
}

/** Builds the MCP server instance for one caller. Transports call it per request or connection. */
export type CallerServerFactory = (caller: ServerCaller) => McpServer;

/** The tools, resources and prompts a server registers. */
export interface ServerRegistrations {
  /** Tools, in registration order. */
  readonly tools?: readonly ToolRegistration[];
  /** Resources, in registration order. */
  readonly resources?: readonly ResourceRegistration[];
  /** Prompts, in registration order. */
  readonly prompts?: readonly PromptRegistration[];
}

/**
 * Builds the MCP server for one caller. Called once per HTTP request and once per stdio
 * connection (plus once for a discarded `server/discover` probe), so it must stay cheap.
 *
 * The server always offers the tools, resources and prompts capabilities, so `tools/list` answers
 * an empty list rather than "method not found" before anything is registered. It offers
 * per-resource subscriptions only on `2026-07-28`, where `subscriptions/listen` delivers them;
 * 2025-era HTTP is served statelessly and has no stream to deliver on.
 *
 * @param dependencies - What the composition root supplies once per process.
 * @param caller - Who this instance serves.
 * @param registrations - What to register; each list defaults to its registry's product list.
 * @returns A server ready for the transport to connect.
 */
export function buildServer(
  dependencies: ServerDependencies,
  caller: ServerCaller,
  registrations: ServerRegistrations = {},
): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: capabilitiesFor(caller.era), logger: createSdkLogger(dependencies.logger) },
  );
  const { gate, targets } = dependencies;
  if (gate === undefined || targets === undefined) {
    return server;
  }
  const registryDependencies = { ...dependencies, ...caller, gate, targets };
  registerTools(server, registryDependencies, registrations.tools);
  registerResources(server, registryDependencies, registrations.resources);
  registerPrompts(server, registryDependencies, registrations.prompts);
  return server;
}

/** The capabilities a server instance declares up front for its era. */
function capabilitiesFor(era: ProtocolEra): ServerCapabilities {
  return { tools: {}, prompts: {}, resources: { subscribe: era === "modern" } };
}

/**
 * Routes the MCP SDK's own diagnostics into the server's logger. The SDK otherwise writes them
 * with `console.debug`, which goes to stdout and would corrupt the stdio protocol channel, and
 * bypasses the redactor that the logger applies to every line.
 *
 * @param logger - The server's logger.
 * @returns A sink for `McpServer` and `createMcpHandler`'s `logger` option.
 */
export function createSdkLogger(logger: Logger): SdkLogger {
  const component = { component: "mcp-sdk" };
  return {
    debug: (...args: unknown[]) => logger.debug(component, format(...args)),
    warn: (...args: unknown[]) => logger.warn(component, format(...args)),
  };
}
