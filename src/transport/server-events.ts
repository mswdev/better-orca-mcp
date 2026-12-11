import { InMemoryServerEventBus, type ServerEventBus } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { ResourceChangePublisher } from "../resources/registry.js";

/**
 * The process's change events: one bus that both transports deliver from, and the publisher that
 * the rest of the server calls. Over HTTP the SDK's `subscriptions/listen` streams subscribe to
 * the bus directly (`createMcpHandler`'s `bus` option); over stdio a forwarder relays it to the
 * connection's server instance.
 */
export interface ServerEvents {
  /** The bus every `subscriptions/listen` stream listens on. */
  readonly bus: ServerEventBus;
  /** Publishes resource changes onto the bus. */
  readonly publisher: ResourceChangePublisher;
}

/**
 * Creates the process's single event bus and its publisher.
 *
 * @param logger - Receives errors thrown by a listener while an event is delivered.
 * @returns The bus and the publisher that writes to it.
 */
export function createServerEvents(logger: Logger): ServerEvents {
  const bus = new InMemoryServerEventBus((error) => {
    logger.error({ err: error }, "A change listener failed");
  });
  return { bus, publisher: createChangePublisher(bus) };
}

/**
 * Publishes resource changes onto a bus, as the events `subscriptions/listen` streams expect
 * (`ServerEvent` in `@modelcontextprotocol/server`).
 *
 * @param bus - The bus to publish on.
 * @returns A publisher that does not depend on which transport is running.
 */
export function createChangePublisher(bus: ServerEventBus): ResourceChangePublisher {
  return {
    resourceUpdated: (uri) => bus.publish({ kind: "resource_updated", uri }),
    resourcesChanged: () => bus.publish({ kind: "resources_list_changed" }),
  };
}
