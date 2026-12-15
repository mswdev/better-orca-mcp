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
 * holds the rest.
 *
 * The generator (`scripts/vendor-orca-client/client-bundle.ts`, `WS_SUBSTITUTE`) points the
 * bundle's `ws` imports here; nothing else in the process imports this module. Everything but the
 * one option is `ws` unchanged: the constructor's other arguments, the static members, events and
 * methods are inherited.
 */
import WebSocket, { type ClientOptions, type WebSocketProtocols } from "ws";

/** The option set on every client socket built here; a caller's own value is overridden. */
export const ONE_FRAME_PER_TURN: Readonly<ClientOptions> = { allowSynchronousEvents: false };

/** The constructor's second and third arguments, as `ws` takes them. */
export type WebSocketArguments = readonly [
  protocols: WebSocketProtocols | ClientOptions | undefined,
  options: ClientOptions | undefined,
];

/**
 * The arguments passed on to `ws`: unchanged for the server's end of a socket (`address` null);
 * for a client, the options with {@link ONE_FRAME_PER_TURN}. `ws` takes options in second place
 * when no subprotocols are given, and then ignores a third argument; this keeps that reading.
 *
 * @param address - The address, or null for the server's end of a socket.
 * @param protocols - Subprotocols, or the options in their place.
 * @param options - The options, when subprotocols come second.
 * @returns The second and third arguments for `ws`'s constructor.
 */
export function oneFramePerTurnArguments(
  address: string | URL | null,
  protocols: WebSocketProtocols | ClientOptions | undefined,
  options: ClientOptions | undefined,
): WebSocketArguments {
  if (address === null) {
    return [protocols, options];
  }
  if (isOptions(protocols)) {
    return [undefined, { ...protocols, ...ONE_FRAME_PER_TURN }];
  }
  return [protocols, { ...options, ...ONE_FRAME_PER_TURN }];
}

/** `ws`'s own test: an object that is not a list of subprotocols is the options. */
function isOptions(value: WebSocketProtocols | ClientOptions | undefined): value is ClientOptions {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `ws`'s WebSocket, handling one frame per loop turn on every client socket.
 *
 * @example new DeferredWebSocket("wss://orca.example.com", { maxPayload: 1024 })
 */
export default class DeferredWebSocket extends WebSocket {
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
    super(address, ...oneFramePerTurnArguments(address, protocols, options));
  }
}
