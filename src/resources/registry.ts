import type { McpServer } from "@modelcontextprotocol/server";
import type { ResourceDependencies, ResourceRegistration } from "./_shared/resource-context.js";
import { ORCA_CATALOG_RESOURCE } from "./catalog/orca-catalog-resource.js";
import { ORCA_RPC_CATALOG_RESOURCE } from "./catalog/orca-rpc-catalog-resource.js";
import { ORCA_DOCTOR_RESOURCE } from "./doctor/orca-doctor-resource.js";
import { ORCA_AGENTS_STATUS_RESOURCE } from "./live/orca-agents-status-resource.js";
import { ORCA_NOTIFICATIONS_RESOURCE } from "./live/orca-notifications-resource.js";
import { ORCA_TARGETS_RESOURCE } from "./targets/orca-targets-resource.js";

export type {
  ResourceChangePublisher,
  ResourceDependencies,
  ResourceRegistration,
} from "./_shared/resource-context.js";
export { startLiveResourceUpdates } from "./live/live-resource-updates.js";

/** Every resource, in registration order. */
export const RESOURCE_REGISTRATIONS: readonly ResourceRegistration[] = [
  ORCA_TARGETS_RESOURCE,
  ORCA_DOCTOR_RESOURCE,
  ORCA_CATALOG_RESOURCE,
  ORCA_RPC_CATALOG_RESOURCE,
  ORCA_AGENTS_STATUS_RESOURCE,
  ORCA_NOTIFICATIONS_RESOURCE,
];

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
