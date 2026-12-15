/**
 * The part of `ws` 8.23.1 (Orca's locked version) that this server's own code and its tests use.
 * The vendored Orca client imports `ws` as plain JavaScript and needs no declaration; the package
 * ships no types of its own. Read from `node_modules/ws/lib/websocket.js`,
 * `lib/websocket-server.js` and `lib/receiver.js`.
 */
declare module "ws" {
  import type { EventEmitter } from "node:events";
  import type { ClientRequestArgs, IncomingMessage } from "node:http";
  import type { AddressInfo } from "node:net";

  /** The subprotocols a client offers: one name or a list. */
  export type WebSocketProtocols = string | readonly string[];

  /** A client socket's options; `ws` also accepts every `http.request()` option. */
  export interface ClientOptions extends ClientRequestArgs {
    /** False: each `message`, `ping` and `pong` is emitted in a loop turn of its own. */
    readonly allowSynchronousEvents?: boolean;
    readonly perMessageDeflate?: boolean | object;
    readonly maxPayload?: number;
    readonly handshakeTimeout?: number;
  }

  /** A WebSocket: a client when built with an address, the server's end when built with `null`. */
  class WebSocket extends EventEmitter {
    static readonly CONNECTING: 0;
    static readonly OPEN: 1;
    static readonly CLOSING: 2;
    static readonly CLOSED: 3;
    constructor(
      address: string | URL | null,
      protocols?: WebSocketProtocols | ClientOptions,
      options?: ClientOptions,
    );
    readonly readyState: 0 | 1 | 2 | 3;
    readonly bufferedAmount: number;
    send(data: string | Buffer, callback?: (error?: Error) => void): void;
    ping(data?: string | Buffer, mask?: boolean, callback?: (error?: Error) => void): void;
    pong(data?: string | Buffer, mask?: boolean, callback?: (error?: Error) => void): void;
    close(code?: number, reason?: string | Buffer): void;
    terminate(): void;
  }

  /** The server side, used by tests as a stand-in runtime. */
  class WebSocketServer extends EventEmitter {
    constructor(options: { host?: string; port?: number; noServer?: boolean });
    address(): AddressInfo | string;
    handleUpgrade(
      request: IncomingMessage,
      socket: import("node:stream").Duplex,
      head: Buffer,
      callback: (socket: WebSocket) => void,
    ): void;
    close(callback?: (error?: Error) => void): void;
  }

  /** The frame parser behind every socket; tests watch its events. */
  class Receiver extends EventEmitter {}

  export { Receiver, WebSocket, WebSocketServer };
  export default WebSocket;
}
