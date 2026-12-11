import type { McpServer } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { Env } from "../config/env.js";
import type { TargetRegistry } from "../fleet/target-registry.js";
import type { AuthContext } from "../policy/auth-context.js";
import type { PolicyGate } from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";

/**
 * Tells subscribed MCP clients that resources changed, whichever transport is running. Live
 * feeds call it; the transport delivers each change on the clients' open `subscriptions/listen`
 * streams (`2026-07-28`), or as a list-changed notification to a 2025-era stdio client. A call
 * with no subscriber does nothing.
 */
export interface ResourceChangePublisher {
  /**
   * Publishes `notifications/resources/updated` for one resource.
   *
   * @param uri - The resource's URI, exactly as it is registered.
   */
  resourceUpdated(uri: string): void;

  /** Publishes `notifications/resources/list_changed`: resources were added or removed. */
  resourcesChanged(): void;
}

/**
 * Everything a resource needs, built once per MCP server instance. The same fields as
 * `ToolDependencies` (siblings cannot share a type), plus the change publisher.
 */
export interface ResourceDependencies {
  /** The only path to Orca. A resource never reaches a backend any other way. */
  readonly gate: PolicyGate;
  /** The targets a resource may name. */
  readonly targets: TargetRegistry;
  /** Who is calling, as the transport established it. */
  readonly auth: AuthContext;
  /** How the caller reached this server. */
  readonly mode: TransportMode;
  /** The validated configuration. */
  readonly env: Env;
  /** The server's logger (stderr, redacted). */
  readonly logger: Logger;
  /** Announces resource changes to subscribed clients. */
  readonly changes: ResourceChangePublisher;
}

/** Registers one resource or resource template on a server. */
export type ResourceRegistration = (server: McpServer, dependencies: ResourceDependencies) => void;

/** Every resource, in registration order. */
export const RESOURCE_REGISTRATIONS: readonly ResourceRegistration[] = [];

/**
 * Registers resources on a server.
 *
 * @param server - The server instance being built.
 * @param dependencies - What the resources need.
 * @param registrations - The resources to register; {@link RESOURCE_REGISTRATIONS} outside tests.
 */
export function registerResources(
  server: McpServer,
  dependencies: ResourceDependencies,
  registrations: readonly ResourceRegistration[] = RESOURCE_REGISTRATIONS,
): void {
  for (const register of registrations) {
    register(server, dependencies);
  }
}
