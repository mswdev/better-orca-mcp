/**
 * TEST SUPPORT ONLY: a recorder of what Orca's client sees at the moment it parses a frame, for the
 * tests that prove each native frame is charged to the call that asked for it.
 *
 * - **Two readings** at each parse:
 *   - `inherited`: the {@link callLabels} store at the parse. It is the call's label only if Node
 *     carries the call's async context through the socket's connection and `ws`'s deferred emit.
 *   - `explicit`: the label of the product's frame account (`frameAccounts` in
 *     `backend/_shared/answer-budget.ts`): the account the product's socket took when the call
 *     built it, set around each of its messages, which the counted parse charges.
 * - **The control.** With {@link connectionContext} set, the socket opens its TCP or TLS connection
 *   inside that other label and another account, as `ws`'s own `netConnect` and `tlsConnect` would
 *   (ws 8.23.1, `lib/websocket.js` 1115-1140). A reading carried by the connection then follows it.
 *
 * The test files mock `deferred-web-socket.js` with {@link accountedSocketModule}, since `vi.mock`
 * must be called in the test file itself. It numbers the product's sockets and adds the control;
 * the account each carries is the product's own.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { connect as connectNet, isIP, type NetConnectOpts, type Socket } from "node:net";
import { type ConnectionOptions, connect as connectTls } from "node:tls";
import type { ClientOptions, WebSocketProtocols } from "ws";
import {
  type AccountedRun,
  type AnswerAccount,
  AnswerBudget,
  callAccounts,
  frameAccounts,
} from "../../backend/_shared/answer-budget.js";
import type * as SocketModule from "../../backend/native/socket/deferred-web-socket.js";

/** The label of the call whose work is current: set around a call, read at each parse. */
export const callLabels = new AsyncLocalStorage<string>();

/** The label each account was made for. */
const accountLabels = new WeakMap<AnswerAccount, string | undefined>();

/** A run that never closes: an account made on it holds what it is charged until the test ends. */
const OPEN_RUN: AccountedRun = { keep: () => undefined };

/**
 * A fresh account, labelled, on a budget whose target is the label.
 *
 * @param label - The call's label.
 * @param budget - The budget; a roomy one of its own by default.
 * @returns The account.
 */
export function labelledAccount(label: string, budget = new AnswerBudget()): AnswerAccount {
  const account = budget.accountFor({ ...OPEN_RUN }, label);
  accountLabels.set(account, label);
  return account;
}

/**
 * Runs work as a call: inside its label and, when given, its account, as the paired channel dials.
 *
 * @param label - The call's label.
 * @param account - The account; none when undefined.
 * @param work - The call.
 * @returns What the work returns.
 */
export function runAs<Result>(
  label: string,
  account: AnswerAccount | undefined,
  work: () => Result,
): Result {
  return callLabels.run(label, () =>
    account === undefined ? callAccounts.exit(work) : callAccounts.run(account, work),
  );
}

/** A budget that labels each account it makes with the {@link callLabels} store of its call. */
export class LabelledBudget extends AnswerBudget {
  override accountFor(run: AccountedRun, target: string): AnswerAccount {
    const account = super.accountFor(run, target);
    if (!accountLabels.has(account)) {
      accountLabels.set(account, callLabels.getStore());
    }
    return account;
  }
}

/** One socket the product built: its serial, and the label of the account it took then. */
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

/** The socket whose message is being emitted: set around each `message`, outside the product's. */
const emittingSockets = new AsyncLocalStorage<BuiltSocket>();

/** When `account` is set, sockets built from then on open their connection inside that label. */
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
    runAs(account, labelledAccount(account), () => {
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
    readonly #built: BuiltSocket = {
      serial: nextSerial++,
      account: labelOf(callAccounts.getStore()),
    };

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
      return emittingSockets.run(this.#built, () => super.emit(event, ...args));
    }
  }
  return { ...original, default: AccountedWebSocket };
}

/** The label an account was made for; undefined for no account. */
function labelOf(account: AnswerAccount | undefined): string | undefined {
  return account === undefined ? undefined : accountLabels.get(account);
}

/**
 * Records every `JSON.parse` from now on, with both readings, until the returned function runs.
 * A frame the counted parse refuses is never handed to `JSON.parse`, so it has no record.
 *
 * @returns The records, and a function that puts `JSON.parse` back.
 */
export function recordParses(): {
  readonly parses: ParseRecord[];
  readonly restore: () => void;
} {
  const original = JSON.parse;
  const parses: ParseRecord[] = [];
  JSON.parse = (text: string, reviver?: (key: string, value: unknown) => unknown): unknown => {
    const value: unknown = original(text, reviver);
    const frame = frameAccounts.getStore();
    parses.push({
      value,
      inherited: callLabels.getStore(),
      explicit: labelOf(frame?.account),
      isFrame: frame !== undefined,
      socket: emittingSockets.getStore()?.serial,
    });
    return value;
  };
  return { parses, restore: () => (JSON.parse = original) };
}
