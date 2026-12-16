import { randomUUID } from "node:crypto";
import { countValue } from "../../../redaction/call-budget.js";
import { type RedactionBudget, redactValue, STRICT_CHARACTER_BUDGET } from "../../../redaction.js";
import { callAccounts } from "../../_shared/answer-budget.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { BackendSubscription, BackendSubscriptionEvent } from "../../backend.js";
import { OrcaBackendError } from "../../errors.js";
import { clientCapabilitiesFor } from "../client-capabilities.js";
import {
  type FrameLimits,
  type FramePacer,
  type FrameSize,
  type FrameWeight,
  frameBytes,
  frameEstimateMs,
  WaitingLine,
} from "../frame-pacer.js";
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
 * Marks a notice of this server's own among a subscription's `data` events: a
 * {@link RuntimeChangedNotice} or an {@link OverloadedNotice}. No Orca result at the pin has this
 * key, and a runtime's frame that carries it is delivered without it ({@link withoutNoticeKey}),
 * so only this server's notices hold it.
 */
export const RUNTIME_CHANGED_NOTICE_KEY = "orcaMcpNotice";
/** Starts every client id this server sends, so Orca's logs show whose watcher it is. */
const CLIENT_ID_PREFIX = "better-orca-mcp-";
/** The error after every redial failed. */
const CONNECTION_LOST_MESSAGE = "The subscription's connection was lost and could not be restored.";
/** The error when the runtime sent frames faster than they can be checked. */
const OVERLOADED_MESSAGE =
  "The target's Orca sent this stream's events faster than this server can check them for secrets, so the stream was ended; it can be opened again later.";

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
 * The `data` event a subscription delivers just before it ends with a retryable error because the
 * runtime sent frames faster than they can be checked for secrets. It carries nothing from the
 * runtime.
 */
export interface OverloadedNotice {
  readonly [RUNTIME_CHANGED_NOTICE_KEY]: "overloaded";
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
  /** The target's pacer, shared by all its subscriptions. */
  readonly pacer: FramePacer;
  /** What one frame may hold, what it is estimated to cost, and how much may wait. */
  readonly frameLimits: FrameLimits;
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
  private readonly waiting = new WaitingLine<SocketEntry>((entry) => this.handleEntry(entry));

  /**
   * @param request - Method, parameters, call context and start timeout.
   * @param dependencies - Client, preparation, dial limit, limits, pacer and event sink.
   */
  constructor(
    private readonly request: SubscriptionRequest,
    private readonly dependencies: SubscriptionDependencies,
  ) {
    this.params = subscriptionParams(request);
    dependencies.pacer.add(this.waiting);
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

  /**
   * Stops every wait and dial, closes the socket and waits, bounded, for it to finish closing.
   * Everything before the first `await` runs at once, in the caller's turn, so no frame of the
   * same read is decrypted after it: aborting the stop signal makes Orca's dial remove its message
   * handler if the dial has not settled yet, and set the `closing` flag that handler returns on
   * if it has (`onAbort`, `cleanupSocketListeners`, `close` and `onMessage`,
   * `src/shared/remote-runtime/requests/remote-runtime-subscription-dial.ts:89-111,125-139,186-198,247-252`).
   */
  private async shutDown(): Promise<void> {
    this.stop.abort();
    this.waiting.clear();
    this.dependencies.pacer.remove(this.waiting);
    this.dependencies.onFinished();
    this.transport?.close();
    this.transport = undefined;
    const settled = new AbortController();
    const closed = this.socketClosed.finally(() => settled.abort());
    const waitMs = this.dependencies.limits.closeWaitMs;
    await Promise.race([closed, waitUnlessAborted(waitMs, settled.signal)]);
  }

  /**
   * Passes the protocol check, then opens one socket within the target's dial limit. The socket is
   * opened outside any answer account, so it carries none however the stream was started: a
   * long-lived socket never holds a call's account past that call, and its frames are not answers.
   */
  private async dial(): Promise<void> {
    const prepared = await this.dependencies.prepare(this.stop.signal);
    this.observeRuntime(prepared.runtimeId);
    this.generation += 1;
    const socket = closeSignal();
    const callbacks = this.callbacksFor(this.generation, socket.markClosed);
    const openSocket = () => callAccounts.exit(() => this.subscribe(prepared, callbacks));
    const transport = await this.dependencies.withDialSlot(openSocket, this.stop.signal);
    this.adopt(transport, socket.closed);
  }

  /** Asks Orca's client for the stream's socket on the prepared connection. */
  private subscribe(
    prepared: PreparedDial,
    callbacks: RemoteRuntimeTransportSubscriptionCallbacks<unknown>,
  ): Promise<RemoteRuntimeTransportSubscription> {
    return this.dependencies.client.subscribeRemoteRuntimeTransport<unknown>(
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

  /**
   * Callbacks that act only while their socket is the current one. What a socket reports joins
   * its line, so it is handled in order: a failure or a close after the frames before it. The
   * next socket opens only once the close is handled, so one line never holds two sockets'
   * frames.
   */
  private callbacksFor(
    generation: number,
    markClosed: () => void,
  ): RemoteRuntimeTransportSubscriptionCallbacks<unknown> {
    return {
      onResponse: (response) => {
        if (this.isCurrent(generation)) {
          this.admit(response);
        }
      },
      onError: (error) => {
        if (this.isCurrent(generation)) {
          this.enqueue({ kind: "socket_error", error });
        }
      },
      onClose: () => {
        markClosed();
        if (this.isCurrent(generation)) {
          this.enqueue({ kind: "socket_closed" });
        }
      },
    };
  }

  /**
   * Weighs a reply and puts it in line behind those waiting. When the line has no room for it,
   * the runtime is sending faster than its frames can be checked, and the stream ends.
   */
  private admit(response: RuntimeRpcResponse<unknown>): void {
    const { pacer, frameLimits } = this.dependencies;
    const started = pacer.clock.now();
    const size = response.ok ? countFrame(response.result, frameLimits) : NO_SIZE;
    const weight = frameWeight(size, frameLimits, pacer.clock.now() - started);
    if (!this.waiting.hasRoomFor(weight, frameLimits)) {
      this.endOverloaded();
      return;
    }
    this.waiting.push({ kind: "response", response }, weight);
    pacer.wake();
  }

  /** Puts a socket's failure or close in line; it costs what any frame does. */
  private enqueue(entry: SocketEntry): void {
    const weight = frameWeight(NO_SIZE, this.dependencies.frameLimits, 0);
    this.waiting.push(entry, weight);
    this.dependencies.pacer.wake();
  }

  /**
   * Handles one entry of the line in its turn. A reply cannot throw here: Orca's client hands
   * over only what `JSON.parse` made of a frame with at most 64 levels and 256 Ki structural
   * tokens (`REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS`,
   * `src/shared/remote-runtime/requests/remote-runtime-request-frames.ts:13-16`), and
   * {@link deliver} keeps the consumer's own errors.
   */
  private handleEntry(entry: SocketEntry): void {
    if (entry.kind === "response") {
      this.handleResponse(entry.response);
      return;
    }
    if (entry.kind === "socket_error") {
      this.handleSocketError(entry.error);
      return;
    }
    void this.recover();
  }

  /**
   * Ends the stream because the runtime sends frames faster than they can be checked: the notice
   * first, then a retryable error, and the socket closes at once (see {@link shutDown}).
   */
  private endOverloaded(): void {
    const notice: OverloadedNotice = { [RUNTIME_CHANGED_NOTICE_KEY]: "overloaded" };
    this.deliver({ type: "data", data: notice });
    const { target, operation } = this.request.context;
    const error = new OrcaBackendError({
      code: "backend_unavailable",
      message: OVERLOADED_MESSAGE,
      retryable: true,
      target,
      operation,
    });
    this.finish({ type: "error", error });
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
    const budget = frameBudget(this.dependencies.frameLimits);
    this.deliver({
      type: "data",
      data: withoutNoticeKey(redactValue(response.result, "content", budget)),
    });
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

/** What one socket reported, waiting its turn in the line. */
type SocketEntry =
  | { readonly kind: "response"; readonly response: RuntimeRpcResponse<unknown> }
  | { readonly kind: "socket_error"; readonly error: unknown }
  | { readonly kind: "socket_closed" };

/** The size of an entry with no result: a failure, a socket's error or its close. */
const NO_SIZE: FrameSize = { rows: 0, characters: 0 };

/**
 * A result's size, counted as the redactor counts it, up to just past the frame's bounds: one
 * over them is withheld when handled, which costs no more than what was counted.
 */
function countFrame(result: unknown, limits: FrameLimits): FrameSize {
  const { rows, characters } = countValue(result, {
    rows: limits.maxRows,
    characters: limits.maxCharacters,
  });
  return { rows, characters };
}

/** A frame's weight: its estimated cost and memory, and the time spent weighing it. */
function frameWeight(size: FrameSize, limits: FrameLimits, spentMs: number): FrameWeight {
  return { estimateMs: frameEstimateMs(size, limits), bytes: frameBytes(size), spentMs };
}

/** The redaction budget of one frame: its own rows and characters. */
function frameBudget(limits: FrameLimits): RedactionBudget {
  return {
    rows: limits.maxRows,
    strictCharacters: STRICT_CHARACTER_BUDGET,
    contentCharacters: limits.maxCharacters,
  };
}

/**
 * A runtime's frame as it is delivered: without {@link RUNTIME_CHANGED_NOTICE_KEY} at its top
 * level, so no runtime can make its own frame read as one of this server's notices (a restart, or
 * an end for sending too fast). The key is dropped rather than the frame withheld: no Orca result
 * at the pin has it, so dropping it loses no Orca data and the rest of the event is kept.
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
