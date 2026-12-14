import type { McpServer } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { Env } from "../../config/env.js";
import type { EventJournal } from "../../events/event-journal.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { AuthContext } from "../../policy/auth-context.js";
import type { PolicyGate } from "../../policy/gate.js";
import type { TransportMode } from "../../policy/tier.js";
import type { ClientEra } from "./client-input.js";

/**
 * Everything a tool needs, built once per MCP server instance (one HTTP request, or one stdio
 * connection). `resources/` and `prompts/` declare the same fields: the layer rules forbid
 * sibling units from sharing a type, and the server passes one object that satisfies all three.
 */
export interface ToolDependencies {
  /** The only path to Orca. A tool never reaches a backend any other way. */
  readonly gate: PolicyGate;
  /** The targets a tool may name: the operator's allow-list is already applied. */
  readonly targets: TargetRegistry;
  /** Who is calling, as the transport established it. */
  readonly auth: AuthContext;
  /** How the caller reached this server. */
  readonly mode: TransportMode;
  /** The protocol era of the request or connection, which decides how the client is asked. */
  readonly era: ClientEra;
  /** The validated configuration. */
  readonly env: Env;
  /** The server's logger (stderr, redacted). */
  readonly logger: Logger;
  /** The live-event journal, one per process; absent where live events are not served. */
  readonly journal?: EventJournal;
}

/**
 * Registers one tool on a server. Every tool declares all four annotations (`readOnlyHint`,
 * `destructiveHint`, `idempotentHint`, `openWorldHint`), an input schema and an output schema;
 * the registry test fails otherwise. Registering does no other work: over HTTP a server
 * instance is built for every request.
 */
export type ToolRegistration = (server: McpServer, dependencies: ToolDependencies) => void;
