import { type AnswerAccount, callAccounts } from "../../backend/_shared/answer-budget.js";
import type { LocalSender } from "../../backend/native/backend/local-socket-request.js";
import { AnswerMemoryFullError } from "../../backend/native/native-errors.js";
import type {
  OrcaClient,
  PairedRuntimeConnection,
  RemoteRuntimeTransportSubscription,
  RemoteRuntimeTransportSubscriptionCallbacks,
  RuntimeMetadata,
  RuntimeRpcResponse,
} from "../../backend/native/orca-client.js";
import { RemoteRuntimeClientError } from "../../backend/native/orca-client.js";
import { compatibleStatus, FAKE_RUNTIME_ID, okReply } from "./fake-replies.js";

/** Obviously fake credentials; tests check that they never leak. */
export const FAKE_DEVICE_TOKEN = "fake-device-token-0123456789";
/** The fake host key; registered as a secret by the backend. */
export const FAKE_HOST_PUBLIC_KEY = "fake-host-public-key-0123456789";
/** The fake local runtime's auth token. */
export const FAKE_LOCAL_AUTH_TOKEN = "fake-local-auth-token-0123456789";

/** One saved pairing in the fake store. */
export interface FakeEnvironment {
  readonly id: string;
  readonly name: string;
  readonly deviceToken: string;
}

/** One request the fake received on a socket of its own. */
export interface SentRequest {
  readonly connection: PairedRuntimeConnection;
  readonly method: string;
  readonly params: unknown;
  readonly timeoutMs: number;
  readonly envelope: unknown;
  readonly validateStatus: unknown;
  readonly signal: AbortSignal | undefined;
  readonly clientCapabilities: readonly string[];
  /** The answer account the request was dialled in; `undefined` when it was dialled in none. */
  readonly account: AnswerAccount | undefined;
}

/** One request the fake received on the local socket. */
export interface LocalRequest {
  readonly metadata: RuntimeMetadata;
  readonly method: string;
  readonly params: unknown;
  readonly timeoutMs: number;
}

/** Answers a request: a reply, or a promise of one; throw to fail the request. */
export type Responder<Request> = (
  request: Request,
) => RuntimeRpcResponse<unknown> | Promise<RuntimeRpcResponse<unknown>>;

/** Answers `status.get` with a compatible status, and anything else with `{ method }`. */
export function defaultResponder(request: {
  readonly method: string;
}): RuntimeRpcResponse<unknown> {
  return request.method === "status.get"
    ? okReply(compatibleStatus())
    : okReply({ method: request.method });
}

/** The router's words for a frame it could not read (`remote-runtime-request-response-router.ts`). */
const INVALID_FRAME_MESSAGE = "Remote Orca runtime returned an invalid response frame.";

/**
 * Charges an answer's text to the account it was dialled in, as the counted parse does.
 *
 * @param account - The dial's account.
 * @param reply - The answer.
 * @returns The answer, when its charge was admitted.
 * @throws RemoteRuntimeClientError `invalid_runtime_response` when there is no account or the
 *   charge is refused.
 */
function chargedTo(
  account: AnswerAccount | undefined,
  reply: RuntimeRpcResponse<unknown>,
): RuntimeRpcResponse<unknown> {
  if (account === undefined || !account.charge(JSON.stringify(reply).length)) {
    throw new RemoteRuntimeClientError("invalid_runtime_response", INVALID_FRAME_MESSAGE);
  }
  return reply;
}

/** What a {@link FakeSubscriptionSocket} was opened with. */
export interface OpenedSubscription {
  readonly callbacks: RemoteRuntimeTransportSubscriptionCallbacks<unknown>;
  readonly params: unknown;
  readonly options:
    | { readonly signal?: AbortSignal; readonly clientCapabilities?: readonly string[] }
    | undefined;
  readonly holdCloses: boolean;
  /** The answer account the stream was opened in; the backend opens streams in none. */
  readonly account: AnswerAccount | undefined;
}

/**
 * One fake subscription socket. Tests drive it: deliver responses, drop it, or let a close
 * finish. Like Orca's transport, `close()` makes `onClose` follow once the socket has closed,
 * here on the next microtask unless `holdCloses` is set.
 */
export class FakeSubscriptionSocket implements RemoteRuntimeTransportSubscription {
  /** Orca's request id for the stream. */
  readonly requestId = "subscription-request-1";
  /** How many times `close()` was called. */
  closeCalls = 0;
  /** Set when the socket has closed. */
  isClosed = false;

  /** The subscriber's callbacks. */
  readonly callbacks: RemoteRuntimeTransportSubscriptionCallbacks<unknown>;
  /** The parameters sent. */
  readonly params: unknown;
  /** The options sent. */
  readonly options: OpenedSubscription["options"];
  /** The answer account the stream was opened in. */
  readonly account: OpenedSubscription["account"];
  /** When true, `close()` does not complete until `finishClose()`. */
  private readonly holdCloses: boolean;

  /**
   * @param opened - What the subscriber sent, and whether closes are held.
   */
  constructor(opened: OpenedSubscription) {
    this.callbacks = opened.callbacks;
    this.params = opened.params;
    this.options = opened.options;
    this.account = opened.account;
    this.holdCloses = opened.holdCloses;
  }

  /** Closes the socket; `onClose` follows. */
  readonly close = (): void => {
    this.closeCalls += 1;
    if (!this.holdCloses) {
      queueMicrotask(() => this.finishClose());
    }
  };

  /** Completes a close: `onClose` fires once. */
  finishClose(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.callbacks.onClose?.();
  }

  /**
   * Delivers a result.
   *
   * @param result - Orca's result.
   * @param runtimeId - The answering runtime.
   */
  deliver(result: unknown, runtimeId = FAKE_RUNTIME_ID): void {
    this.callbacks.onResponse(okReply(result, runtimeId));
  }

  /**
   * Drops the connection the way Orca's transport reports it: `onError`, then `onClose`.
   *
   * @param error - The error reported first.
   */
  drop(error = new RemoteRuntimeClientError("remote_runtime_unavailable", "socket dropped")): void {
    this.callbacks.onError(error);
    this.finishClose();
  }
}

/**
 * A hand-written stand-in for Orca's vendored client. It records every call, answers requests
 * through replaceable responders, and hands out {@link FakeSubscriptionSocket}s. Requests honour
 * their abort signal like Orca's: an abort rejects with the signal's reason.
 */
export class FakeOrcaClient implements OrcaClient {
  /** Data directories the E2EE latch was pointed at. */
  readonly latchDirectories: (string | null)[] = [];
  /** Sinks installed for the store reader's warnings. */
  readonly warningSinks: ((message: string) => void)[] = [];
  /** Data directories whose store was read. */
  readonly storeReads: string[] = [];
  /** The saved pairings. */
  environments: FakeEnvironment[] = [
    { id: "env-1", name: "harness", deviceToken: FAKE_DEVICE_TOKEN },
  ];
  /** When set, reading the store throws it. */
  storeError: Error | undefined;
  /** Requests sent on sockets of their own. */
  readonly requests: SentRequest[] = [];
  /** Answers remote requests. */
  responder: Responder<SentRequest> = defaultResponder;
  /** Requests sent on the local socket. */
  readonly localRequests: LocalRequest[] = [];
  /** Answers local requests. */
  localResponder: Responder<LocalRequest> = defaultResponder;
  /** The local runtime's metadata; reading it throws when this is an error. */
  metadata: RuntimeMetadata | Error = {
    runtimeId: FAKE_RUNTIME_ID,
    authToken: FAKE_LOCAL_AUTH_TOKEN,
  } as RuntimeMetadata;
  /** Every subscription socket opened, in order. */
  readonly sockets: FakeSubscriptionSocket[] = [];
  /** Errors to throw from the next subscription dials, first first. */
  readonly subscribeFailures: unknown[] = [];
  /** When set, a subscription dial waits for this promise before opening. */
  subscribeHeldUntil: Promise<void> | undefined;
  /** When true, socket closes wait for `finishClose()`. */
  holdCloses = false;

  /** {@inheritDoc OrcaClient.configureRemoteRuntimeE2EEV2HostLatch} */
  readonly configureRemoteRuntimeE2EEV2HostLatch: OrcaClient["configureRemoteRuntimeE2EEV2HostLatch"] =
    (directory) => {
      this.latchDirectories.push(directory);
    };

  /** {@inheritDoc OrcaClient.setEnvironmentStoreWarningSink} */
  readonly setEnvironmentStoreWarningSink: OrcaClient["setEnvironmentStoreWarningSink"] = (
    sink,
  ) => {
    this.warningSinks.push(sink);
  };

  /** {@inheritDoc OrcaClient.readPersistedEnvironmentStore} */
  readonly readPersistedEnvironmentStore: OrcaClient["readPersistedEnvironmentStore"] = (
    directory,
  ) => {
    this.storeReads.push(directory);
    if (this.storeError !== undefined) {
      throw this.storeError;
    }
    return { environments: this.environments };
  };

  /** Selects by id or unique name; otherwise throws, naming a path as Orca's error does. */
  readonly resolveEnvironmentFromStore: OrcaClient["resolveEnvironmentFromStore"] = (
    store,
    selector,
  ) => {
    const matches = store.environments.filter(
      (each) => each.id === selector || each.name === selector,
    );
    const [match] = matches;
    if (match === undefined || matches.length > 1) {
      throw new Error(`Unknown environment ${selector} in /path/to/data`);
    }
    return match;
  };

  /** {@inheritDoc OrcaClient.getPreferredPairedRuntimeConnection} */
  readonly getPreferredPairedRuntimeConnection: OrcaClient["getPreferredPairedRuntimeConnection"] =
    (environment) => ({
      endpoint: "wss://orca.example.com:6768",
      hostPublicKeyB64: FAKE_HOST_PUBLIC_KEY,
      credential: { deviceToken: (environment as FakeEnvironment).deviceToken },
    });

  /**
   * Records the request and answers it with {@link responder}, as Orca's router with this server's
   * counted parse would: the answer's text is charged to the account the request was dialled in
   * before it is returned, and a request dialled in no account, or whose charge is refused, ends
   * as an invalid answer (`countedRequestFrameParse`). Orca's signature takes eight positional
   * arguments, so the fake takes them as one tuple.
   */
  readonly sendRemoteRuntimeRequestOnSocket: OrcaClient["sendRemoteRuntimeRequestOnSocket"] = (
    ...args
  ) => {
    const [
      connection,
      method,
      params,
      timeoutMs,
      envelope,
      validateStatus,
      signal,
      clientCapabilities,
    ] = args;
    const request = {
      connection,
      method,
      params,
      timeoutMs,
      envelope,
      validateStatus,
      signal,
      clientCapabilities,
      account: callAccounts.getStore(),
    };
    this.requests.push(request);
    return untilAborted(
      async () => chargedTo(request.account, await this.responder(request)),
      signal,
    ) as never;
  };

  /**
   * Opens a {@link FakeSubscriptionSocket}, unless a queued failure or the signal says otherwise.
   * Orca's signature takes six positional arguments, so the fake takes them as one tuple.
   */
  readonly subscribeRemoteRuntimeTransport: OrcaClient["subscribeRemoteRuntimeTransport"] = async (
    ...args
  ) => {
    const [, , params, , callbacks, options] = args;
    await this.subscribeHeldUntil;
    options?.signal?.throwIfAborted();
    if (this.subscribeFailures.length > 0) {
      throw this.subscribeFailures.shift();
    }
    const socket = new FakeSubscriptionSocket({
      callbacks: callbacks as RemoteRuntimeTransportSubscriptionCallbacks<unknown>,
      params,
      options,
      holdCloses: this.holdCloses,
      account: callAccounts.getStore(),
    });
    this.sockets.push(socket);
    return socket;
  };

  /** Returns {@link metadata}, or throws it when it is an error. */
  readonly readMetadata: OrcaClient["readMetadata"] = () => {
    if (this.metadata instanceof Error) {
      throw this.metadata;
    }
    return this.metadata;
  };

  /**
   * Stands in for the backend's local reader: records the local request and answers it with
   * {@link localResponder}, charging the answer's line to the call's account first, as the reader
   * does; a refused charge is the answer's own failure. Pass it as the backend's `sendLocal`.
   */
  readonly sendLocal: LocalSender = async (local, deadline, options) => {
    const request = { ...local, timeoutMs: deadline.remainingMs() };
    this.localRequests.push(request);
    const reply = await this.localResponder(request);
    if (!options.account.charge(JSON.stringify(reply).length)) {
      throw deadline.answerFailed(new AnswerMemoryFullError());
    }
    return reply as never;
  };

  /** The most recent subscription socket. */
  lastSocket(): FakeSubscriptionSocket {
    const socket = this.sockets.at(-1);
    if (socket === undefined) {
      throw new Error("No subscription socket was opened.");
    }
    return socket;
  }
}

/** Runs work, rejecting with the signal's reason if it aborts first. */
function untilAborted<Value>(
  work: () => Promise<Value>,
  signal: AbortSignal | undefined,
): Promise<Value> {
  if (signal === undefined) {
    return work();
  }
  if (signal.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise<Value>((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    work().then(resolve, reject);
  });
}
