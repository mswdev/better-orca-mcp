import { randomUUID } from "node:crypto";
import { redactValue } from "../../../redaction.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { BackendSubscription, BackendSubscriptionEvent } from "../../backend.js";
import type { OrcaBackendError } from "../../errors.js";
import { clientCapabilitiesFor } from "../client-capabilities.js";
import { mapOrcaFailure, mapThrown } from "../native-errors.js";
import {
  isEndResult,
  type OrcaClient,
  type PairedRuntimeConnection,
  type RemoteRuntimeTransportSubscription,
  type RemoteRuntimeTransportSubscriptionCallbacks,
  type RuntimeRpcResponse,
} from "../orca-client.js";
import {
  backoffDelayMs,
  type SubscriptionLimits,
  waitUnlessAborted,
} from "./subscription-limits.js";

/** The terminal stream, whose watchers are told apart by a client id. */
export const TERMINAL_SUBSCRIBE_METHOD = "terminal.subscribe";
/**
 * Marks a {@link RuntimeChangedNotice}. No Orca result at the pin has this key, and a runtime's
 * frame that carries it is delivered without it ({@link withoutNoticeKey}), so only this server's
 * notices hold it.
 */
export const RUNTIME_CHANGED_NOTICE_KEY = "orcaMcpNotice";
/** Starts every client id this server sends, so Orca's logs show whose watcher it is. */
const CLIENT_ID_PREFIX = "better-orca-mcp-";
/** The error after every redial failed. */
const CONNECTION_LOST_MESSAGE = "The subscription's connection was lost and could not be restored.";

/**
 * The `data` event a subscription delivers when the target's runtime restarted: everything read
 * before may be stale, so a consumer should read the state it depends on again. Events from the
 * new runtime follow.
 */
export interface RuntimeChangedNotice {
  readonly [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed";
  /** The new runtime's id. */
  readonly runtimeId: string;
}

/**
 * True for a {@link RuntimeChangedNotice}.
 *
 * @param data - A `data` event's payload.
 * @returns Whether it is the notice rather than an Orca event.
 */
export function isRuntimeChangedNotice(data: unknown): data is RuntimeChangedNotice {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as Record<string, unknown>)[RUNTIME_CHANGED_NOTICE_KEY] === "runtime_changed"
  );
}

/** What is subscribed to. */
export interface SubscriptionRequest {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>> | undefined;
  readonly context: CallContext;
  /** How long each dial may take to start the stream. */
  readonly startTimeoutMs: number;
}

/** A connection that passed the protocol check, and the runtime that answered it. */
export interface PreparedDial {
  readonly connection: PairedRuntimeConnection;
  readonly runtimeId: string;
}

/** What a subscription works with; the backend supplies it. */
export interface SubscriptionDependencies {
  readonly client: OrcaClient;
  /**
   * Reads the target's connection and passes the protocol check (one `status.get` unless a fresh
   * verdict is cached). Its failure says why the target cannot be reached.
   */
  readonly prepare: (signal: AbortSignal) => Promise<PreparedDial>;
  /** Runs a socket's opening inside the target's dial limit. */
  readonly withDialSlot: <Value>(open: () => Promise<Value>, signal: AbortSignal) => Promise<Value>;
  /** The connection was lost: the next dial must check the protocol again. */
  readonly onConnectionLost: () => void;
  /** Tells the protocol check which runtime answered. */
  readonly noteRuntimeId: (runtimeId: string) => void;
  readonly limits: SubscriptionLimits;
  readonly onEvent: (event: BackendSubscriptionEvent) => void;
  /** Called once, when the subscription stops for good. */
  readonly onFinished: () => void;
}

/**
 * One live subscription: one socket at a time, opened with Orca's
 * `subscribeRemoteRuntimeTransport`. Results arrive as content-redacted `data` events. An
 * `{ type: "end" }` result delivers `end` and closes the socket (the server leaves it open). An
 * Orca failure delivers `error`. When the socket drops, the subscription redials: each attempt
 * first runs the protocol check, whose `status.get` classifies the loss. A refused pairing ends
 * the subscription with `target_unauthenticated`; an unreachable runtime is retried with backoff,
 * at most `maxReconnectAttempts` times until a new socket delivers a response; a changed runtime
 * id delivers a {@link RuntimeChangedNotice} before the new socket's events. After `close()`
 * resolves no event arrives and the socket is closed.
 */
export class NativeSubscription implements BackendSubscription {
  private readonly params: Readonly<Record<string, unknown>> | undefined;
  private readonly stop = new AbortController();
  private transport: RemoteRuntimeTransportSubscription | undefined;
  private socketClosed: Promise<void> = Promise.resolve();
  private generation = 0;
  private runtimeId: string | undefined;
  private redialsWithoutResponse = 0;
  private isStopped = false;
  private closing: Promise<void> | undefined;

  /**
   * @param request - Method, parameters, call context and start timeout.
   * @param dependencies - Client, preparation, dial limit, limits and event sink.
   */
  constructor(
    private readonly request: SubscriptionRequest,
    private readonly dependencies: SubscriptionDependencies,
  ) {
    this.params = subscriptionParams(request);
  }

  /**
   * Opens the first socket.
   *
   * @throws Whatever preparing or dialing throws; the caller maps it.
   */
  async open(): Promise<void> {
    await this.dial();
  }

  /** {@inheritDoc BackendSubscription.close} */
  close(): Promise<void> {
    if (this.closing === undefined) {
      this.isStopped = true;
      this.closing = this.shutDown();
    }
    return this.closing;
  }

  /** Stops every wait and dial, closes the socket and waits, bounded, for it to finish closing. */
  private async shutDown(): Promise<void> {
    this.stop.abort();
    this.dependencies.onFinished();
    this.transport?.close();
    this.transport = undefined;
    const settled = new AbortController();
    const closed = this.socketClosed.finally(() => settled.abort());
    const waitMs = this.dependencies.limits.closeWaitMs;
    await Promise.race([closed, waitUnlessAborted(waitMs, settled.signal)]);
  }

  /** Passes the protocol check, then opens one socket within the target's dial limit. */
  private async dial(): Promise<void> {
    const prepared = await this.dependencies.prepare(this.stop.signal);
    this.observeRuntime(prepared.runtimeId);
    this.generation += 1;
    const socket = closeSignal();
    const callbacks = this.callbacksFor(this.generation, socket.markClosed);
    const openSocket = () =>
      this.dependencies.client.subscribeRemoteRuntimeTransport<unknown>(
        prepared.connection,
        this.request.method,
        this.params,
        this.request.startTimeoutMs,
        callbacks,
        {
          signal: this.stop.signal,
          clientCapabilities: clientCapabilitiesFor(this.request.method),
        },
      );
    const transport = await this.dependencies.withDialSlot(openSocket, this.stop.signal);
    this.adopt(transport, socket.closed);
  }

  /** Keeps a newly opened socket, or closes it when the subscription stopped meanwhile. */
  private adopt(transport: RemoteRuntimeTransportSubscription, closed: Promise<void>): void {
    if (this.isStopped) {
      transport.close();
      return;
    }
    this.transport = transport;
    this.socketClosed = closed;
  }

  /** Callbacks that act only while their socket is the current one. */
  private callbacksFor(
    generation: number,
    markClosed: () => void,
  ): RemoteRuntimeTransportSubscriptionCallbacks<unknown> {
    return {
      onResponse: (response) => {
        if (this.isCurrent(generation)) {
          this.handleResponse(response);
        }
      },
      onError: (error) => {
        if (this.isCurrent(generation)) {
          this.handleSocketError(error);
        }
      },
      onClose: () => {
        markClosed();
        if (this.isCurrent(generation)) {
          void this.recover();
        }
      },
    };
  }

  /** One reply on the stream: an event, the end, or a failure. */
  private handleResponse(response: RuntimeRpcResponse<unknown>): void {
    if (!response.ok) {
      this.finish({ type: "error", error: mapOrcaFailure(response.error, this.request.context) });
      return;
    }
    this.redialsWithoutResponse = 0;
    this.observeRuntime(response._meta.runtimeId);
    if (isEndResult(response.result)) {
      this.finish({ type: "end" });
      return;
    }
    this.deliver({ type: "data", data: withoutNoticeKey(redactValue(response.result, "content")) });
  }

  /**
   * A failure of the socket itself. Orca's transport follows every one with `onClose`
   * (`fail` in `src/shared/remote-runtime/requests/remote-runtime-subscription-dial.ts`), so a
   * dropped connection is left to the redial that `onClose` starts; anything else ends it.
   */
  private handleSocketError(error: unknown): void {
    const mapped = mapThrown(error, this.request.context);
    if (!mapped.retryable) {
      this.finish({ type: "error", error: mapped });
    }
  }

  /** Records which runtime answered, delivering the notice when it changed. */
  private observeRuntime(runtimeId: string): void {
    this.dependencies.noteRuntimeId(runtimeId);
    const previous = this.runtimeId;
    this.runtimeId = runtimeId;
    if (previous !== undefined && previous !== runtimeId) {
      const notice: RuntimeChangedNotice = {
        [RUNTIME_CHANGED_NOTICE_KEY]: "runtime_changed",
        runtimeId,
      };
      this.deliver({ type: "data", data: notice });
    }
  }

  /** The socket closed without `close()`: forget the protocol verdict and redial. */
  private async recover(): Promise<void> {
    this.transport = undefined;
    this.dependencies.onConnectionLost();
    await this.redialWithBackoff();
  }

  /**
   * Redials until a socket opens, a lasting error ends it, or the attempts run out. The count
   * carries over between losses and resets only when a socket delivers a response, so a runtime
   * that accepts and then drops every socket cannot keep the subscription redialing forever.
   */
  private async redialWithBackoff(): Promise<void> {
    const { limits } = this.dependencies;
    while (this.redialsWithoutResponse < limits.maxReconnectAttempts) {
      const delayMs = backoffDelayMs(this.redialsWithoutResponse, limits);
      this.redialsWithoutResponse += 1;
      await waitUnlessAborted(delayMs, this.stop.signal);
      if (this.isStopped || (await this.redialed())) {
        return;
      }
    }
    const error = callError(this.request.context, "target_unreachable", CONNECTION_LOST_MESSAGE);
    this.finish({ type: "error", error });
  }

  /** One redial. True when done: open, stopped, or ended by a lasting error. */
  private async redialed(): Promise<boolean> {
    try {
      await this.dial();
      return true;
    } catch (error) {
      return this.isStopped || !this.continuesAfter(mapThrown(error, this.request.context));
    }
  }

  /** True for an error worth redialing after; otherwise ends the subscription with it. */
  private continuesAfter(error: OrcaBackendError): boolean {
    if (error.retryable) {
      return true;
    }
    this.finish({ type: "error", error });
    return false;
  }

  /** Delivers a final event, then closes. */
  private finish(event: BackendSubscriptionEvent): void {
    this.deliver(event);
    void this.close();
  }

  /**
   * Hands an event to the consumer unless stopped. A consumer that throws must not stop the
   * stream or surface as an unhandled rejection from a socket callback, so its error is dropped.
   */
  private deliver(event: BackendSubscriptionEvent): void {
    if (this.isStopped) {
      return;
    }
    try {
      this.dependencies.onEvent(event);
    } catch {
      // The consumer's own failure; the subscription carries on.
    }
  }

  /** True while a socket's callbacks may act: it is the latest, and the subscription is open. */
  private isCurrent(generation: number): boolean {
    return generation === this.generation && !this.isStopped;
  }
}

/**
 * A runtime's frame as it is delivered: without {@link RUNTIME_CHANGED_NOTICE_KEY} at its top
 * level, so no runtime can make its own frame read as one of this server's notices (such as a
 * restart). The key is dropped rather than the frame withheld: no Orca result at the pin has it,
 * so dropping it loses no Orca data and the rest of the event is kept.
 */
function withoutNoticeKey(data: unknown): unknown {
  if (
    typeof data !== "object" ||
    data === null ||
    !Object.hasOwn(data, RUNTIME_CHANGED_NOTICE_KEY)
  ) {
    return data;
  }
  const { [RUNTIME_CHANGED_NOTICE_KEY]: _dropped, ...rest } = data as Record<string, unknown>;
  return rest;
}

/** A promise that resolves once `markClosed` is called. */
function closeSignal(): { readonly closed: Promise<void>; readonly markClosed: () => void } {
  // The executor runs at once, so `markClosed` is assigned before it is returned.
  let markClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve;
  });
  return { closed, markClosed };
}

/**
 * The parameters sent: the caller's, plus a fresh client id for `terminal.subscribe`. Without
 * one, a second watcher of the same terminal evicts the first, because the server keys watchers
 * by handle alone (`src/main/runtime/rpc/methods/terminal/terminal-subscribe-method.ts:51-59`).
 * A caller's own `client` is replaced, so this server's watchers never evict each other.
 */
function subscriptionParams(
  request: SubscriptionRequest,
): Readonly<Record<string, unknown>> | undefined {
  if (request.method !== TERMINAL_SUBSCRIBE_METHOD) {
    return request.params;
  }
  const client = { id: `${CLIENT_ID_PREFIX}${randomUUID()}`, type: "desktop" };
  return { ...request.params, client };
}
