/**
 * TEST SUPPORT ONLY: a prototype of charging each native frame to the call that asked for it, and
 * a recorder of what Orca's client sees at the moment it parses a frame. Nothing here is product
 * code: the tests use it to decide how the product should charge native answers before anything
 * is built on it.
 *
 * - **Two readings** at each parse:
 *   - `inherited`: the {@link callAccounts} store at the parse. It is the call's account only if
 *     Node carries the call's async context through the socket's connection and `ws`'s deferred
 *     emit.
 *   - `explicit`: the {@link frameAccounts} store. The accounted socket reads {@link callAccounts}
 *     once, when Orca's client builds it inside the call, and sets that account around the emit of
 *     each of its messages. Orca's client opens, decrypts and parses a frame synchronously inside
 *     its `message` listener (bundle lines 4240-4244 and 3830-3920).
 * - **The control.** With {@link connectionContext} set, the accounted socket opens its TCP or
 *   TLS connection inside that other account, as `ws`'s own `netConnect` and `tlsConnect` would
 *   (ws 8.23.1, `lib/websocket.js` 1115-1140). A reading carried by the connection then follows
 *   it.
 *
 * The test file mocks `deferred-web-socket.js` with {@link accountedSocketModule}, since `vi.mock`
 * must be called in the test file itself.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { connect as connectNet, isIP, type NetConnectOpts, type Socket } from "node:net";
import { type ConnectionOptions, connect as connectTls } from "node:tls";
import type { ClientOptions, WebSocketProtocols } from "ws";
import type * as SocketModule from "../../backend/native/socket/deferred-web-socket.js";

/** The account of the call whose run is current: set around a call, read when its socket is built. */
export const callAccounts = new AsyncLocalStorage<string>();

/** The socket whose message is being emitted: set around each `message` event. */
export const frameAccounts = new AsyncLocalStorage<BuiltSocket>();

/** One socket the accounted socket class built: its serial and the account it took then. */
export interface BuiltSocket {
  readonly serial: number;
  readonly account: string | undefined;
}

/** Every socket built since the last {@link forgetBuiltSockets}, in the order they were built. */
export const builtSockets: BuiltSocket[] = [];

/** Empties {@link builtSockets}. The serials keep counting, so a serial is never reused. */
export function forgetBuiltSockets(): void {
  builtSockets.length = 0;
}

/** The next socket's serial. */
let nextSerial = 0;

/** When `account` is set, sockets built from then on open their connection inside that account. */
export const connectionContext: { account: string | undefined } = { account: undefined };

/** What a test sees at one call of `JSON.parse`. */
export interface ParseRecord {
  readonly value: unknown;
  readonly inherited: string | undefined;
  readonly explicit: string | undefined;
  /** Whether the parse ran inside a socket's `message` event, so it parsed a frame's text. */
  readonly isFrame: boolean;
  /** The serial of the socket whose message it parsed, when it parsed one. */
  readonly socket: number | undefined;
}

/** The options `ws` hands a connection function, as `http.request` passes them on. */
type ConnectOptions = NetConnectOpts & ConnectionOptions & { socketPath?: string };

/**
 * Opens the connection as `ws` would, inside the control's account.
 *
 * @param isSecure - Whether the address is `wss:`.
 * @param account - The account to open it in.
 * @returns A connection function for `ws`'s `createConnection` option.
 */
function connectInside(isSecure: boolean, account: string): (options: ConnectOptions) => Socket {
  return (options) =>
    callAccounts.run(account, () => {
      if (!isSecure) {
        return connectNet({ ...options, path: options.socketPath } as NetConnectOpts);
      }
      const host = options.host ?? "";
      const servername = options.servername ?? (isIP(host) ? "" : host);
      return connectTls({ ...options, path: undefined, servername });
    });
}

/**
 * The socket's options, with the control's connection function when the control is set. Orca's
 * client passes its options in the place of the subprotocols
 * (`remote-runtime-request-own-socket.ts:237-240`).
 */
function connectionArguments(
  address: string | URL | null,
  protocols: WebSocketProtocols | ClientOptions | undefined,
  options: ClientOptions | undefined,
): [WebSocketProtocols | ClientOptions | undefined, ClientOptions | undefined] {
  const account = connectionContext.account;
  if (account === undefined || address === null) {
    return [protocols, options];
  }
  const isSecure = String(address).startsWith("wss:");
  const given = typeof protocols === "object" && !Array.isArray(protocols) ? protocols : {};
  return [
    { ...given, createConnection: connectInside(isSecure, account) } as ClientOptions,
    options,
  ];
}

/**
 * The socket module, its socket replaced by one that carries its call's account.
 *
 * @param original - The real `deferred-web-socket.js`.
 * @returns The module to mock it with.
 */
export function accountedSocketModule(original: typeof SocketModule): typeof SocketModule {
  class AccountedWebSocket extends original.default {
    readonly #built: BuiltSocket = { serial: nextSerial++, account: callAccounts.getStore() };

    constructor(
      address: string | URL | null,
      protocols?: WebSocketProtocols | ClientOptions,
      options?: ClientOptions,
    ) {
      super(address, ...connectionArguments(address, protocols, options));
      builtSockets.push(this.#built);
    }

    override emit(event: string | symbol, ...args: unknown[]): boolean {
      if (event !== "message") {
        return super.emit(event, ...args);
      }
      return frameAccounts.run(this.#built, () => super.emit(event, ...args));
    }
  }
  return { ...original, default: AccountedWebSocket };
}

/**
 * Records every `JSON.parse` from now on, with both readings, until the returned function runs.
 *
 * @param refuse - Throws instead of returning, for a parse this returns true for: the prototype of
 *   a counted parse that refuses.
 * @returns The records, and a function that puts `JSON.parse` back.
 */
export function recordParses(refuse: (record: ParseRecord) => boolean = () => false): {
  readonly parses: ParseRecord[];
  readonly restore: () => void;
} {
  const original = JSON.parse;
  const parses: ParseRecord[] = [];
  JSON.parse = (text: string, reviver?: (key: string, value: unknown) => unknown): unknown => {
    const value: unknown = original(text, reviver);
    const frame = frameAccounts.getStore();
    const record = {
      value,
      inherited: callAccounts.getStore(),
      explicit: frame?.account,
      isFrame: frame !== undefined,
      socket: frame?.serial,
    };
    parses.push(record);
    if (refuse(record)) {
      throw new Error("Refused: no account to charge this frame to.");
    }
    return value;
  };
  return { parses, restore: () => (JSON.parse = original) };
}
