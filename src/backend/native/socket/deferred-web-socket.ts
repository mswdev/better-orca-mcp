/**
 * The WebSocket class the vendored Orca client builds every socket from, in place of `ws`'s own.
 *
 * Orca's client parses, decrypts, inflates and drops some frames (keep-alive frames, frames that
 * are not replies, every frame of a call) before any code of this server sees them, and `ws`
 * emits every complete frame of one socket read in the same loop turn. So a runtime that packs
 * frames together could hold the event loop for as long as their handling takes. With `ws`'s
 * `allowSynchronousEvents: false` the receiver emits one `message`, `ping` or `pong` and waits
 * for the next loop turn before it reads the next frame (`ws/lib/receiver.js`, the `DEFER_EVENT`
 * branches), so each socket handles at most one frame per turn and the socket's own backpressure
 * holds the rest. A client socket built here also offers no permessage-deflate (see
 * {@link CLIENT_SOCKET_OPTIONS}), because `ws` emits a compressed text message outside that turn.
 *
 * Each socket also carries the account of the call that built it (`callAccounts` in
 * `backend/_shared/answer-budget.ts`): it reads the dial's account once, at construction, and sets
 * it around the emit of each `message`, where Orca's request router charges the frame before
 * parsing it (`counted-request-frames.ts`). A socket built outside any dial (a stream's) carries
 * none. It reads nothing of a frame, and the emit of every other event, and every emit's return
 * value, are `ws`'s own.
 *
 * The generator (`scripts/vendor-orca-client/client-bundle.ts`, `WS_SUBSTITUTE`) points the
 * bundle's `ws` imports here; nothing else in the process imports this module. Everything but the
 * two options and the account is `ws` unchanged: the constructor's other arguments, the static
 * members, events and methods are inherited.
 */
import WebSocket, { type ClientOptions, type WebSocketProtocols } from "ws";
import { callAccounts, frameAccounts, type SocketAccount } from "../../_shared/answer-budget.js";

/**
 * The options set on every client socket built here, each overriding a caller's own value.
 *
 * - `allowSynchronousEvents: false`: one `message`, `ping` or `pong` per socket per loop turn.
 * - `perMessageDeflate: false`: no permessage-deflate offer. With the extension, `ws` emits a
 *   compressed text message from its inflate callback, not in a turn of its own
 *   (`ws/lib/receiver.js`, `this._state === INFLATING || this._allowSynchronousEvents`), up to ten
 *   at once across the process (`ws/lib/permessage-deflate.js`, `zlibLimiter`). Nothing changes
 *   with an honest Orca: its server never accepts the offer (`ws`'s server default, and Orca's
 *   `src/main/runtime/rpc/transports/websocket/ws-transport.ts` sets none), and its frames are
 *   sealed and compressed inside. A runtime that answers with the extension anyway fails the
 *   handshake (`ws/lib/websocket.js`, "Server sent a Sec-WebSocket-Extensions header but no
 *   extension was requested"). Orca's stream dial already turns it off for `browser.screencast`.
 */
export const CLIENT_SOCKET_OPTIONS: Readonly<ClientOptions> = {
  allowSynchronousEvents: false,
  perMessageDeflate: false,
};

/** The constructor's second and third arguments, as `ws` takes them. */
export type WebSocketArguments = readonly [
  protocols: WebSocketProtocols | ClientOptions | undefined,
  options: ClientOptions | undefined,
];

/**
 * The arguments passed on to `ws`: unchanged for the server's end of a socket (`address` null);
 * for a client, the options with {@link CLIENT_SOCKET_OPTIONS}. `ws` takes options in second place
 * when no subprotocols are given, and then ignores a third argument; this keeps that reading.
 *
 * @param address - The address, or null for the server's end of a socket.
 * @param protocols - Subprotocols, or the options in their place.
 * @param options - The options, when subprotocols come second.
 * @returns The second and third arguments for `ws`'s constructor.
 */
export function clientSocketArguments(
  address: string | URL | null,
  protocols: WebSocketProtocols | ClientOptions | undefined,
  options: ClientOptions | undefined,
): WebSocketArguments {
  if (address === null) {
    return [protocols, options];
  }
  if (isOptions(protocols)) {
    return [undefined, { ...protocols, ...CLIENT_SOCKET_OPTIONS }];
  }
  return [protocols, { ...options, ...CLIENT_SOCKET_OPTIONS }];
}

/** `ws`'s own test: an object that is not a list of subprotocols is the options. */
function isOptions(value: WebSocketProtocols | ClientOptions | undefined): value is ClientOptions {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `ws`'s WebSocket, handling one frame per loop turn and offering no permessage-deflate on every
 * client socket, and carrying the account of the call that built it.
 *
 * @example new DeferredWebSocket("wss://orca.example.com", { maxPayload: 1024 })
 */
export default class DeferredWebSocket extends WebSocket {
  /** The dial's account, read once here, inside the call that builds the socket. */
  readonly #account: SocketAccount = { account: callAccounts.getStore() };

  /**
   * @param address - The address to connect to, or null for the server's end of a socket.
   * @param protocols - Subprotocols, or the options in their place.
   * @param options - The options, when subprotocols come second.
   */
  constructor(
    address: string | URL | null,
    protocols?: WebSocketProtocols | ClientOptions,
    options?: ClientOptions,
  ) {
    super(address, ...clientSocketArguments(address, protocols, options));
  }

  /**
   * `ws`'s emit, with the socket's account set around a `message`'s listeners; every other event
   * as it is. The store's `run` adds no way to throw: a listener's throw is `ws`'s as before.
   *
   * @param event - The event.
   * @param args - Its arguments, passed on unchanged.
   * @returns What `ws`'s emit returns.
   */
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event !== "message") {
      return super.emit(event, ...args);
    }
    return frameAccounts.run(this.#account, () => super.emit(event, ...args));
  }
}
