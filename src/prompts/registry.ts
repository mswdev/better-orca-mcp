import type { McpServer } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { Env } from "../config/env.js";
import type { TargetRegistry } from "../fleet/target-registry.js";
import type { AuthContext } from "../policy/auth-context.js";
import type { PolicyGate } from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";

/**
 * Everything a prompt needs, built once per MCP server instance. The same fields as
 * `ToolDependencies`: the layer rules forbid sibling units from sharing a type.
 */
export interface PromptDependencies {
  /** The only path to Orca. A prompt never reaches a backend any other way. */
  readonly gate: PolicyGate;
  /** The targets a prompt may name. */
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

/** Registers one prompt on a server. */
export type PromptRegistration = (server: McpServer, dependencies: PromptDependencies) => void;

/** Every prompt, in registration order. */
export const PROMPT_REGISTRATIONS: readonly PromptRegistration[] = [];

/**
 * Registers prompts on a server.
 *
 * @param server - The server instance being built.
 * @param dependencies - What the prompts need.
 * @param registrations - The prompts to register; {@link PROMPT_REGISTRATIONS} outside tests.
 */
export function registerPrompts(
  server: McpServer,
  dependencies: PromptDependencies,
  registrations: readonly PromptRegistration[] = PROMPT_REGISTRATIONS,
): void {
  for (const register of registrations) {
    register(server, dependencies);
  }
}
