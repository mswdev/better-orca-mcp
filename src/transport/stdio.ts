import type {
  JSONRPCMessage,
  MessageExtraInfo,
  ServerEventBus,
  Transport,
  TransportSendOptions,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { Logger } from "pino";
import { createStdioAuthContext } from "../policy/auth-context.js";
import type { Tier } from "../policy/tier.js";
import type { CallerServerFactory } from "../server.js";
import type { TransportHandle } from "./lifecycle.js";
import { StdioChangeForwarder } from "./stdio-change-forwarder.js";

/** The startup warning when OAuth is turned on but the server serves stdio, where it does nothing. */
export const STDIO_IGNORES_OAUTH_WARNING =
  "MCP_OAUTH_ENABLED=true is ignored: OAuth protects the HTTP transport, and MCP_TRANSPORT=stdio";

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
  /** The connection: `new StdioServerTransport()`, over the process's stdin and stdout, outside tests. */
  readonly connection: Transport;
}

/**
 * Serves MCP over stdio to one local client, `2026-07-28` and 2025-era alike
 * (`serveStdio(factory, { legacy: "serve" })` from `@modelcontextprotocol/server/stdio`). The
 * client is the process that started this server, so it gets the stdio context at the server's
 * tier; there is no authentication.
 *
 * When the client closes stdin, the SDK's transport closes itself and calls its `onclose`
 * (`StdioServerTransport` in `@modelcontextprotocol/server/stdio`); it also closes on a broken
 * stdout and on a message over its read buffer. That alone does not end the process: a watched
 * target's subscription sockets keep it running. So the handle's `clientGone` resolves on that
 * close, and the shutdown handlers then stop the server as a signal does.
 *
 * @param options - Server factory, tier, bus and logger.
 * @returns A handle whose `close` ends the connection and stops relaying change events, and whose
 *   `clientGone` resolves once the connection has closed.
 */
export function startStdioTransport(options: StdioTransportOptions): TransportHandle {
  const forwarder = new StdioChangeForwarder(options.bus, options.logger);
  const auth = createStdioAuthContext(options.serverTier);
  // The executor runs at once, so `markGone` is assigned before it is used.
  let markGone!: () => void;
  const clientGone = new Promise<void>((resolve) => {
    markGone = resolve;
  });
  const handle = serveStdio(
    ({ era }) => forwarder.attach(options.createServer({ auth, mode: "stdio", era }), era),
    {
      legacy: "serve",
      transport: new ClosingObservedTransport(options.connection, markGone),
      onerror: (error) => options.logger.warn({ err: error }, "MCP stdio error"),
    },
  );
  return {
    clientGone,
    close: async () => {
      forwarder.close();
      await handle.close();
    },
  };
}

/**
 * The connection as `serveStdio` sees it, passing everything through and reporting its close.
 * `serveStdio` owns the transport it is given and sets the transport's `onclose` itself, so the
 * close is observed here, beneath whatever it sets, rather than by replacing its handler. It has
 * no `setProtocolVersion`: a stdio connection takes none (`StdioServerTransport` has none).
 */
class ClosingObservedTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void;

  /**
   * @param inner - The real connection.
   * @param onClosed - Called after `serveStdio`'s own handler each time the connection closes.
   */
  constructor(
    private readonly inner: Transport,
    onClosed: () => void,
  ) {
    inner.onclose = () => {
      this.onclose?.();
      onClosed();
    };
    inner.onerror = (error) => this.onerror?.(error);
    inner.onmessage = (message, extra) => this.onmessage?.(message, extra);
  }

  /** Starts reading the connection. */
  start(): Promise<void> {
    return this.inner.start();
  }

  /** Writes one message. */
  send(message: JSONRPCMessage, options?: TransportSendOptions): Promise<void> {
    return this.inner.send(message, options);
  }

  /** Closes the connection, which calls `onclose`. */
  close(): Promise<void> {
    return this.inner.close();
  }
}
