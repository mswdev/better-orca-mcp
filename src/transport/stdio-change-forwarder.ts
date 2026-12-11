import type { McpServer, ServerEvent, ServerEventBus } from "@modelcontextprotocol/server";
import type { Logger } from "pino";
import type { ProtocolEra } from "../server.js";

/** A server instance the forwarder delivers to, with the era it serves. */
interface AttachedServer {
  readonly server: McpServer["server"];
  readonly era: ProtocolEra;
}

/**
 * Relays the process's change events to the stdio connection's server instance. `serveStdio`
 * takes no event bus: it routes the instance's own `send*` notifications onto the open
 * `subscriptions/listen` streams of a `2026-07-28` connection, filtered by each stream's request,
 * and passes them straight through on a 2025-era connection (`@modelcontextprotocol/server`
 * `serveStdio`, "On stdio, serveStdio routes the instance's own sendResourceUpdated()").
 *
 * A 2025-era instance does not offer per-resource subscriptions, so it receives list changes only.
 * Instances leave the forwarder when they close, including the `server/discover` probe instance
 * that `serveStdio` discards when a client falls back to the 2025 handshake.
 */
export class StdioChangeForwarder {
  private readonly attached = new Set<AttachedServer>();
  private readonly unsubscribe: () => void;

  /**
   * Starts listening on the bus.
   *
   * @param bus - The process's event bus.
   * @param logger - Receives notifications that could not be sent.
   */
  constructor(
    bus: ServerEventBus,
    private readonly logger: Logger,
  ) {
    this.unsubscribe = bus.subscribe((event) => this.forward(event));
  }

  /**
   * Delivers future events to a server instance until it closes.
   *
   * @param server - The instance `serveStdio` is about to connect.
   * @param era - The era it serves.
   * @returns The same instance, so the call can wrap a factory's result.
   */
  attach(server: McpServer, era: ProtocolEra): McpServer {
    const entry: AttachedServer = { server: server.server, era };
    this.attached.add(entry);
    server.server.onclose = () => {
      this.attached.delete(entry);
    };
    return server;
  }

  /** Stops listening on the bus and forgets every instance. */
  close(): void {
    this.unsubscribe();
    this.attached.clear();
  }

  /** Sends one event to every attached instance, logging any that cannot be sent. */
  private forward(event: ServerEvent): void {
    for (const entry of this.attached) {
      deliver(entry, event).catch((error: unknown) => {
        this.logger.warn({ err: error }, "Could not send a change notification over stdio");
      });
    }
  }
}

/** Sends one event to one instance as the notification it maps to. */
function deliver(entry: AttachedServer, event: ServerEvent): Promise<void> {
  switch (event.kind) {
    case "resource_updated":
      return entry.era === "modern"
        ? entry.server.sendResourceUpdated({ uri: event.uri })
        : Promise.resolve();
    case "resources_list_changed":
      return entry.server.sendResourceListChanged();
    case "tools_list_changed":
      return entry.server.sendToolListChanged();
    case "prompts_list_changed":
      return entry.server.sendPromptListChanged();
  }
}
