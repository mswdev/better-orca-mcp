import type { ServerEventBus, Transport } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Logger } from "pino";
import { createStdioAuthContext } from "../policy/auth-context.js";
import type { Tier } from "../policy/tier.js";
import type { CallerServerFactory } from "../server.js";
import type { TransportHandle } from "./lifecycle.js";
import { StdioChangeForwarder } from "./stdio-change-forwarder.js";

/** What the stdio transport needs. */
export interface StdioTransportOptions {
  /** The configured server tier, which the single stdio client inherits. */
  readonly serverTier: Tier;
  /** Builds the server instance for the connection. */
  readonly createServer: CallerServerFactory;
  /** The process's event bus. */
  readonly bus: ServerEventBus;
  /** The server's logger. It must not write to stdout, which carries the protocol. */
  readonly logger: Logger;
  /** The connection; the process's stdin and stdout when omitted. */
  readonly connection?: Transport;
}

/**
 * Serves MCP over stdio to one local client, `2026-07-28` and 2025-era alike
 * (`serveStdio(factory, { legacy: "serve" })` from `@modelcontextprotocol/server/stdio`). The
 * client is the process that started this server, so it gets the stdio context at the server's
 * tier; there is no authentication. When the client closes stdin, the connection ends by itself.
 *
 * @param options - Server factory, tier, bus and logger.
 * @returns A handle whose `close` ends the connection and stops relaying change events.
 */
export function startStdioTransport(options: StdioTransportOptions): TransportHandle {
  const forwarder = new StdioChangeForwarder(options.bus, options.logger);
  const auth = createStdioAuthContext(options.serverTier);
  const handle = serveStdio(
    ({ era }) => forwarder.attach(options.createServer({ auth, mode: "stdio", era }), era),
    {
      legacy: "serve",
      transport: options.connection,
      onerror: (error) => options.logger.warn({ err: error }, "MCP stdio error"),
    },
  );
  return {
    close: async () => {
      forwarder.close();
      await handle.close();
    },
  };
}
