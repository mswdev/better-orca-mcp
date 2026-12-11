import type { McpServer } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { Env } from "../config/env.js";
import type { TargetRegistry } from "../fleet/target-registry.js";
import type { AuthContext } from "../policy/auth-context.js";
import type { PolicyGate } from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";

/**
 * Everything a tool needs, built once per MCP server instance (one HTTP request, or one stdio
 * connection). `resources/` and `prompts/` declare the same fields: the layer rules forbid
 * sibling units from sharing a type, and the server passes one object that satisfies all three.
 */
export interface ToolDependencies {
  /** The only path to Orca. A tool never reaches a backend any other way. */
  readonly gate: PolicyGate;
  /** The targets a tool may name. */
  readonly targets: TargetRegistry;
  /** Who is calling, as the transport established it. */
  readonly auth: AuthContext;
  /** How the caller reached this server. */
  readonly mode: TransportMode;
  /** The validated configuration. */
  readonly env: Env;
  /** The server's logger (stderr, redacted). */
  readonly logger: Logger;
}

/**
 * Registers one tool on a server. Every tool declares all four annotations (`readOnlyHint`,
 * `destructiveHint`, `idempotentHint`, `openWorldHint`), an input schema and an output schema;
 * the registry test fails otherwise.
 */
export type ToolRegistration = (server: McpServer, dependencies: ToolDependencies) => void;

/**
 * Every tool, in registration order. The tool list is the same for every caller of one server
 * process: MCP `2026-07-28` forbids `tools/list` from varying per connection.
 */
export const TOOL_REGISTRATIONS: readonly ToolRegistration[] = [];

/**
 * Registers tools on a server.
 *
 * @param server - The server instance being built.
 * @param dependencies - What the tools need.
 * @param registrations - The tools to register; {@link TOOL_REGISTRATIONS} outside tests.
 */
export function registerTools(
  server: McpServer,
  dependencies: ToolDependencies,
  registrations: readonly ToolRegistration[] = TOOL_REGISTRATIONS,
): void {
  for (const register of registrations) {
    register(server, dependencies);
  }
}
