import { randomUUID } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import type { AnswerAccount } from "../../_shared/answer-budget.js";
import { ANSWER_TEXT_LIMITS, MAX_ANSWER_BYTES } from "../../_shared/answer-limits.js";
import { type AnswerSlots, AnswerTicket, FREE_ANSWER_BYTES } from "../../_shared/answer-slots.js";
import type { AnswerRun } from "../../_shared/answer-turns.js";
import { findJsonTextExcess, type JsonTextLimits } from "../../_shared/json-text-count.js";
import { AnswerMemoryFullError, ReplyTooLargeError } from "../native-errors.js";
import {
  daemonSocketDirIsTrusted,
  findTransport,
  isKeepaliveFrame,
  isSafeTimerDelayMs,
  MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES,
  MAX_TIMER_DELAY_MS,
  RuntimeClientError,
  type RuntimeMetadata,
  RuntimeRpcEnvelopeSchema,
  type RuntimeRpcResponse,
  runtimeAccessDeniedError,
} from "../orca-client.js";

/*
 * Orca's words, copied from `sendRequest` in `src/cli/runtime/connection/transport.ts` at the pin,
 * so a client sees the same errors from this reader as from Orca's. The whole file is pinned by
 * its hash in `scripts/vendor-orca-client/entries.json` (`copied`): any change to it at a new pin
 * fails vendoring until this copy is compared with it.
 */
/** Orca's advice with a dropped local connection (`transport.ts:24-27`). */
const TRANSIENT_DISCONNECT_NEXT_STEPS = [
  "Orca is usually busy or restarting: wait a few seconds, then retry. If the command changes something, first check whether it already took effect, and retry with the request ID this error names, if any.",
  "Do not run 'orca open' to recover. Run it only if the user asks, or if 'orca status --json' reports Orca is not running or still cannot connect after about 30 seconds of retries.",
];
const INVALID_TIMEOUT_MESSAGE = `Runtime request timeout must be an integer between 0 and ${MAX_TIMER_DELAY_MS}ms.`;
const NO_TRANSPORT_MESSAGE = "No compatible transport found in Orca runtime metadata.";
const UNTRUSTED_DIRECTORY_MESSAGE = "Orca runtime socket directory is not private to this user.";
const TIMEOUT_MESSAGE = "Timed out waiting for the Orca runtime to respond.";
const CANNOT_CONNECT_MESSAGE = "This terminal could not connect to Orca.";
const CLOSED_MESSAGE = "Orca closed the connection before responding.";
const INVALID_FRAME_MESSAGE = "The Orca runtime returned an invalid response frame.";
const MISMATCHED_ID_MESSAGE = "The Orca runtime returned a mismatched response id.";
const RUNTIME_CHANGED_MESSAGE = "The Orca runtime changed while the request was in flight.";
const RUNTIME_CHANGED_NEXT_STEPS = ["Retry the command."];
const REQUEST_TOO_LONG_MESSAGE = `The serialized runtime request exceeds the ${MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES}-byte local transport limit. Shorten the request before retrying.`;

/** The byte that ends a frame on the local socket. */
const NEWLINE = 0x0a;

/**
 * The longest line parsed where it arrives, without waiting for a turn: a keep-alive is a few
 * bytes, and a line this short costs microseconds to count and parse.
 */
export const INLINE_LINE_BYTES = 4 * 1024;

/** How much of one reply line this reader holds, and how much of it may be parsed. */
export interface LocalReplyLimits {
  /** The longest line, in bytes; a longer one is refused before the rest is read. */
  readonly maxLineBytes: number;
  /** The bytes a line may reach before it waits for one of the server's large-answer slots. */
  readonly freeBytes: number;
  /** What a line's JSON text may hold before it is parsed. */
  readonly text: JsonTextLimits;
}

/** The limits outside tests: the same as every other answer path's. */
export const LOCAL_REPLY_LIMITS: LocalReplyLimits = {
  maxLineBytes: MAX_ANSWER_BYTES,
  freeBytes: FREE_ANSWER_BYTES,
  text: ANSWER_TEXT_LIMITS,
};

/** One request to the local runtime. */
export interface LocalRequest {
  /** The runtime's metadata: where it listens, its id and its auth token. */
  readonly metadata: RuntimeMetadata;
  readonly method: string;
  readonly params: unknown;
}

/** The parts of a call's deadline an exchange reads: what is left of it, and its cancellation. */
export interface LocalDeadline {
  /** Milliseconds left, as a whole number. */
  remainingMs(): number;
  /** Aborts when the call is cancelled or its time runs out. */
  readonly signal: AbortSignal;
  /**
   * Notes an error that reading the answer Orca gave ended with, so the call reports it whatever
   * the clock says, and returns it.
   */
  answerFailed(error: unknown): unknown;
}

/** What one exchange reads with. */
export interface LocalSocketOptions {
  /** The server's slots for large answers, shared with the other paths. */
  readonly slots: AnswerSlots;
  /** The target the answer comes from, as its key in the slots. */
  readonly target: string;
  /** {@link LOCAL_REPLY_LIMITS} outside tests. */
  readonly limits?: LocalReplyLimits;
  /** Opens the socket; `net.createConnection` outside tests. */
  readonly connect?: (endpoint: string) => Socket;
  /**
   * The call's answer turns: a whole reply line is parsed in the call's turn, once the exchange's
   * own clock is stopped (Orca has answered), and a slot taken for a long line is kept until the
   * run closes.
   */
  readonly run: AnswerRun;
  /**
   * The run's account in the server's budget for answer text: each whole line is charged to it
   * before it is parsed, and before a long line waits for its turn.
   */
  readonly account: AnswerAccount;
}

/**
 * Sends one request to this machine's Orca runtime over its local socket and reads the reply, as
 * Orca's own `sendRequest` does (`src/cli/runtime/connection/transport.ts`), but bounded: the
 * reply line is counted in bytes as it arrives and refused once it passes
 * {@link LocalReplyLimits.maxLineBytes}, a line past {@link LocalReplyLimits.freeBytes} waits with
 * the socket paused for one of the server's large-answer slots, and a whole line is counted with
 * the JSON text limits before it is parsed. Orca's local socket writes every reply whole on one
 * line and stages none (`src/main/runtime/rpc/transports/unix-socket-transport.ts:140,199`), and
 * Orca's client reads that line without a limit, so this reader takes its place. Every way out,
 * the reply included, destroys the socket. A refusal is never retried: the call ran.
 *
 * @param request - The runtime's metadata, the method and its parameters.
 * @param deadline - The call's deadline and cancellation.
 * @param options - The server's slots, and the limits and connector for tests.
 * @returns Orca's reply, `ok` or not.
 * @throws RuntimeClientError with Orca's own code and words when the runtime cannot be reached or
 *   answers badly; ReplyTooLargeError when the reply is over a limit; AnswerMemoryFullError when
 *   the server's budget for answer text refuses a whole line, which is charged to the call before
 *   it is parsed; the deadline's abort reason when the call is cancelled.
 */
export function sendLocalRequest(
  request: LocalRequest,
  deadline: LocalDeadline,
  options: LocalSocketOptions,
): Promise<RuntimeRpcResponse<unknown>> {
  return new Promise((resolve, reject) => {
    new LocalSocketExchange({ request, deadline, options, resolve, reject }).start();
  });
}

/** How a local channel sends: {@link sendLocalRequest} outside tests. */
export type LocalSender = typeof sendLocalRequest;

/** Everything one exchange needs, and how it settles. */
interface ExchangeInputs {
  readonly request: LocalRequest;
  readonly deadline: LocalDeadline;
  readonly options: LocalSocketOptions;
  readonly resolve: (response: RuntimeRpcResponse<unknown>) => void;
  readonly reject: (error: unknown) => void;
}

/** How an exchange ended. */
type ExchangeOutcome =
  | { readonly response: RuntimeRpcResponse<unknown> }
  | { readonly error: unknown };

/** One request and its reply on one socket. */
class LocalSocketExchange {
  private readonly requestId = randomUUID();
  private readonly limits: LocalReplyLimits;
  private socket: Socket | undefined;
  private timer: NodeJS.Timeout | undefined;
  private timeoutMs = 0;
  private ticket: AnswerTicket | undefined;
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private isRequestWritten = false;
  private isSettled = false;
  /** True while a whole line that arrived waits for a slot before it is read. */
  private isWholeLineWaiting = false;
  /** How the socket ended while a whole line waited, applied once that line is read. */
  private endedBy: RuntimeClientError | undefined;

  constructor(private readonly inputs: ExchangeInputs) {
    this.limits = inputs.options.limits ?? LOCAL_REPLY_LIMITS;
  }

  /** Checks the timeout and the transport, then opens the socket. */
  start(): void {
    try {
      const timeoutMs = this.inputs.deadline.remainingMs();
      if (!isSafeTimerDelayMs(timeoutMs)) {
        throw new RuntimeClientError("invalid_argument", INVALID_TIMEOUT_MESSAGE);
      }
      this.open(localEndpointOf(this.inputs.request.metadata), timeoutMs);
    } catch (error) {
      this.finish({ error });
    }
  }

  /** Opens the socket and wires every way the exchange can end. */
  private open(endpoint: string, timeoutMs: number): void {
    const connect = this.inputs.options.connect ?? createConnection;
    const socket = connect(endpoint);
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    socket.on("error", (error) => this.onEnded(connectionError(error)));
    socket.on("close", () => this.onEnded(closedError()));
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("connect", () => this.writeRequest(socket));
    this.startClock();
  }

  /** Starts the exchange's timeout, from now, and listens for the call's cancellation. */
  private startClock(): void {
    this.timer = setTimeout(() => this.finish({ error: this.timeoutError() }), this.timeoutMs);
    this.inputs.deadline.signal.addEventListener("abort", this.onAbort, { once: true });
    if (this.inputs.deadline.signal.aborted) {
      this.onAbort();
    }
  }

  /**
   * Stops the exchange's timeout and its listening for the deadline, once a whole line has
   * arrived: Orca has answered, so waiting for the turn to read it never fails the call for time.
   * The call's run still drops the read when the caller cancels.
   */
  private stopClock(): void {
    clearTimeout(this.timer);
    this.inputs.deadline.signal.removeEventListener("abort", this.onAbort);
  }

  /**
   * Ends the exchange when the socket fails or closes, unless a whole line that arrived before is
   * waiting for a slot: Orca's client reads every line that arrived before it sees the end, so
   * that line is read first, and the end counts only if the line was not the reply.
   */
  private onEnded(error: RuntimeClientError): void {
    if (this.isWholeLineWaiting) {
      this.endedBy ??= error;
      return;
    }
    this.finish({ error });
  }

  /** Ends the exchange with the deadline's reason when the call is cancelled. */
  private readonly onAbort = (): void => {
    this.finish({ error: this.inputs.deadline.signal.reason });
  };

  /**
   * Writes the request line, or ends the exchange with the error that stopped it: an exception in
   * a socket's event handler would end the process.
   */
  private writeRequest(socket: Socket): void {
    try {
      const line = this.requestLine();
      this.isRequestWritten = true;
      socket.write(line);
    } catch (error) {
      this.finish({ error });
    }
  }

  /**
   * The request line, keys in the order Orca's client writes them: the id, the runtime's token, the
   * method and its parameters. Orca's own limit on a request applies.
   */
  private requestLine(): string {
    const { metadata, method, params } = this.inputs.request;
    const request = { id: this.requestId, authToken: metadata.authToken, method, params };
    const line = `${JSON.stringify(request)}\n`;
    if (Buffer.byteLength(line, "utf8") > MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES) {
      const data = { effectsApplied: false, requestSent: false };
      throw new RuntimeClientError("invalid_argument", REQUEST_TOO_LONG_MESSAGE, data);
    }
    return line;
  }

  /**
   * Reads one chunk with the socket paused, so chunks are read in order and nothing more arrives
   * while a long line waits for a slot.
   */
  private onData(chunk: Buffer): void {
    const socket = this.socket as Socket;
    socket.pause();
    this.readChunk(chunk).then(
      () => this.afterChunk(socket),
      (error: unknown) => this.finish({ error }),
    );
  }

  /** Ends the exchange if the socket ended while the chunk was read; else lets the next chunk in. */
  private afterChunk(socket: Socket): void {
    if (this.endedBy !== undefined) {
      this.finish({ error: this.endedBy });
      return;
    }
    if (!this.isSettled) {
      socket.resume();
    }
  }

  /** Splits a chunk at its line ends: each piece joins the pending line, each end reads it. */
  private async readChunk(chunk: Buffer): Promise<void> {
    let rest = chunk;
    while (rest.length > 0 && !this.isSettled) {
      const end = rest.indexOf(NEWLINE);
      this.isWholeLineWaiting = end !== -1;
      await this.take(end === -1 ? rest : rest.subarray(0, end));
      // The exchange may have ended while the line waited for a slot: nothing more is read.
      if (end === -1 || this.isSettled) {
        this.isWholeLineWaiting = false;
        return;
      }
      rest = rest.subarray(end + 1);
      await this.readLine();
      this.isWholeLineWaiting = false;
    }
  }

  /** Adds bytes to the pending line, refusing it past the cap and waiting for a slot past the free bytes. */
  private async take(piece: Buffer): Promise<void> {
    this.pending.push(piece);
    this.pendingBytes += piece.length;
    if (this.pendingBytes > this.limits.maxLineBytes) {
      throw new ReplyTooLargeError();
    }
    if (this.pendingBytes > this.limits.freeBytes && this.ticket === undefined) {
      const { slots, target, run } = this.inputs.options;
      const ticket = new AnswerTicket(slots, target);
      this.ticket = ticket;
      run.keep(() => ticket.finish());
      run.markHeavy();
      await ticket.admit();
    }
  }

  /**
   * Reads the pending line as one frame; a blank line is skipped, as Orca's client skips it. A
   * line of at most {@link INLINE_LINE_BYTES} is parsed where it arrives, its clock running: a
   * keep-alive is such a line, and Orca is still working when it comes. A longer line is the
   * answer: the exchange's clock stops (Orca has answered) and the line is counted and parsed in
   * the call's turn.
   */
  private async readLine(): Promise<void> {
    const bytes = this.pendingBytes;
    const text = Buffer.concat(this.pending, bytes).toString("utf8");
    this.pending = [];
    this.pendingBytes = 0;
    if (text.trim().length === 0) {
      return;
    }
    if (!this.inputs.options.account.charge(text.length)) {
      this.stopClock();
      throw this.inputs.deadline.answerFailed(new AnswerMemoryFullError());
    }
    if (bytes > INLINE_LINE_BYTES) {
      this.stopClock();
      await this.inputs.options.run.turn("count-and-parse");
      this.readAnswer(text);
      return;
    }
    this.readFrame(parseCounted(text, this.limits.text));
  }

  /**
   * Reads a long line in its turn. Orca has answered, so a refusal or an invalid frame is the
   * answer's, whatever the clock says by now: the deadline notes it as such.
   */
  private readAnswer(text: string): void {
    try {
      this.readFrame(parseCounted(text, this.limits.text));
    } catch (error) {
      throw this.inputs.deadline.answerFailed(error);
    }
  }

  /** A keepalive restarts the timeout; a reply ends the exchange once its id and runtime match. */
  private readFrame(raw: unknown): void {
    if (isKeepaliveFrame(raw)) {
      this.stopClock();
      this.startClock();
      return;
    }
    const parsed = RuntimeRpcEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new RuntimeClientError("invalid_runtime_response", INVALID_FRAME_MESSAGE);
    }
    // The schema's keepalive member matches only what `isKeepaliveFrame` matched above.
    this.finish({ response: this.checkedReply(parsed.data as RuntimeRpcResponse<unknown>) });
  }

  /** The reply, when it answers this request from the runtime the metadata names. */
  private checkedReply(reply: RuntimeRpcResponse<unknown>): RuntimeRpcResponse<unknown> {
    if (reply.id !== this.requestId) {
      throw new RuntimeClientError("invalid_runtime_response", MISMATCHED_ID_MESSAGE);
    }
    const runtimeId = reply._meta?.runtimeId;
    if (runtimeId && runtimeId !== this.inputs.request.metadata.runtimeId) {
      const data = { nextSteps: RUNTIME_CHANGED_NEXT_STEPS };
      throw new RuntimeClientError("runtime_unavailable", RUNTIME_CHANGED_MESSAGE, data);
    }
    return reply;
  }

  /** Orca's timeout error, which says the request was not sent when it was not. */
  private timeoutError(): RuntimeClientError {
    const data = this.isRequestWritten ? undefined : { requestSent: false };
    return new RuntimeClientError("runtime_timeout", TIMEOUT_MESSAGE, data);
  }

  /**
   * Settles once: stops the timer and destroys the socket, whatever happened. A slot taken for a
   * long line stays with the call's run until the answer's last step has run.
   */
  private finish(outcome: ExchangeOutcome): void {
    if (this.isSettled) {
      return;
    }
    this.isSettled = true;
    clearTimeout(this.timer);
    this.inputs.deadline.signal.removeEventListener("abort", this.onAbort);
    this.socket?.destroy();
    this.pending = [];
    if ("response" in outcome) {
      this.inputs.resolve(outcome.response);
      return;
    }
    this.inputs.reject(outcome.error);
  }
}

/**
 * The local runtime's unix socket or named pipe, as Orca's client finds it: the first of either
 * kind in the metadata. A unix socket must pass Orca's check that a socket under its short daemon
 * directory sits in directories private to this user; a named pipe has no such check in Orca.
 *
 * @param metadata - The runtime's metadata.
 * @param isTrusted - Orca's `daemonSocketDirIsTrusted` outside tests.
 * @returns The socket's path or the pipe's name.
 * @throws RuntimeClientError (`runtime_unavailable`) with Orca's words when there is none, or the
 *   socket's directory is not private.
 */
export function localEndpointOf(
  metadata: RuntimeMetadata,
  isTrusted: (socketPath: string) => boolean = daemonSocketDirIsTrusted,
): string {
  const transport = findTransport(metadata, "unix", "named-pipe");
  if (transport === null) {
    throw new RuntimeClientError("runtime_unavailable", NO_TRANSPORT_MESSAGE);
  }
  if (transport.kind === "unix" && !isTrusted(transport.endpoint)) {
    throw new RuntimeClientError("runtime_unavailable", UNTRUSTED_DIRECTORY_MESSAGE);
  }
  return transport.endpoint;
}

/** Counts a line's JSON text, then parses it; a line over the limits is never parsed. */
function parseCounted(text: string, limits: JsonTextLimits): unknown {
  if (findJsonTextExcess(text, limits) !== undefined) {
    throw new ReplyTooLargeError();
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RuntimeClientError("invalid_runtime_response", INVALID_FRAME_MESSAGE);
  }
}

/** Orca's error for a socket that failed: access denied, or the runtime unreachable. */
function connectionError(error: Error): RuntimeClientError {
  const nextSteps = TRANSIENT_DISCONNECT_NEXT_STEPS;
  return (
    runtimeAccessDeniedError(error) ??
    new RuntimeClientError("runtime_unavailable", CANNOT_CONNECT_MESSAGE, { nextSteps })
  );
}

/** Orca's error for a socket the runtime closed before it replied. */
function closedError(): RuntimeClientError {
  const nextSteps = TRANSIENT_DISCONNECT_NEXT_STEPS;
  return new RuntimeClientError("runtime_unavailable", CLOSED_MESSAGE, { nextSteps });
}
