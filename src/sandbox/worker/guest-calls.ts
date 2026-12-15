/**
 * The two raw host functions the prelude closes over, and the calls in flight. `rawCall` copies a
 * call's arguments out as JSON text, sends them to the server and hands the script a promise;
 * `rawLog` sends one line of output. The server decides every call: the worker never answers one
 * itself, so the server's record holds every call the script made.
 */
import type {
  QuickJSContext,
  QuickJSDeferredPromise,
  QuickJSHandle,
} from "quickjs-emscripten-core";
import { SANDBOX_HOST_FUNCTIONS, type SandboxHostFunction } from "../host.js";
import { cutToBytes } from "../json-data.js";
import { OUTPUT_LINE_OVERHEAD_BYTES } from "../limits.js";
import type { AnswerMessage, WorkerLimits, WorkerMessage } from "../protocol.js";
import type { GuestPrelude, PreludeHooks } from "./guest-prelude.js";
import { readGuestString } from "./guest-strings.js";

/** The longest host function name the prelude passes. */
const MAX_FUNCTION_NAME_LENGTH = 16;

/** Where the worker sends what the script does. */
export interface GuestSender {
  send(message: WorkerMessage): void;
}

/** What the raw host functions need. */
export interface GuestCallsOptions {
  readonly sender: GuestSender;
  readonly limits: WorkerLimits;
}

/** The raw host functions and the calls the server has not answered yet. */
export class GuestCalls {
  private readonly pending = new Map<number, QuickJSDeferredPromise>();
  private lastSequence = 0;
  private outputBytes = 0;
  private isOutputClosed = false;

  /**
   * @param vm - The script's context.
   * @param options - Where messages go, and the limits.
   */
  constructor(
    private readonly vm: QuickJSContext,
    private readonly options: GuestCallsOptions,
  ) {}

  /** How many calls wait for the server's answer. */
  get pendingCount(): number {
    return this.pending.size;
  }

  /**
   * Makes the raw host functions. They never throw into the engine: a host error's message must
   * never reach the script.
   *
   * @returns Handles the caller disposes once the prelude holds the functions.
   */
  createHooks(): PreludeHooks {
    return {
      rawCall: this.vm.newFunction("rawCall", (name, payload) => this.call(name, payload)),
      rawLog: this.vm.newFunction("rawLog", (line) => this.log(line)),
    };
  }

  /**
   * Settles the promise of one call with the server's answer: the value read from JSON, or an
   * `OrcaError` with the server's code and words. An answer for no pending call is ignored.
   *
   * @param answer - The server's answer.
   * @param prelude - The installed prelude, which reads values and builds errors.
   */
  settle(answer: AnswerMessage, prelude: GuestPrelude): void {
    const deferred = this.pending.get(answer.sequence);
    if (deferred === undefined) {
      return;
    }
    this.pending.delete(answer.sequence);
    try {
      settleDeferred(deferred, prelude, answer);
    } finally {
      deferred.dispose();
    }
  }

  /** Disposes the promise of every call still waiting. */
  dispose(): void {
    for (const deferred of this.pending.values()) {
      deferred.dispose();
    }
    this.pending.clear();
  }

  /**
   * `rawCall(name, argumentsJson)`: sends the call and returns its promise. The prelude always
   * passes one of the four names; anything else gives `undefined`. A failure on this side (the
   * engine out of memory, the channel closed) also gives `undefined`, never a host error.
   */
  private call(
    nameHandle?: QuickJSHandle,
    payloadHandle?: QuickJSHandle,
  ): QuickJSHandle | undefined {
    try {
      const name = readGuestString(this.vm, nameHandle, MAX_FUNCTION_NAME_LENGTH);
      const hostFunction = SANDBOX_HOST_FUNCTIONS.find(
        (known) => "text" in name && known === name.text,
      );
      return hostFunction === undefined ? undefined : this.send(hostFunction, payloadHandle);
    } catch {
      return undefined;
    }
  }

  /**
   * Sends one call to the server and returns the promise its answer settles. Past one call over
   * the limit nothing is sent: the server is already stopping the run.
   */
  private send(
    hostFunction: SandboxHostFunction,
    payloadHandle?: QuickJSHandle,
  ): QuickJSHandle | undefined {
    if (this.lastSequence > this.options.limits.hostCalls) {
      return undefined;
    }
    const payload = readGuestString(this.vm, payloadHandle, this.options.limits.argumentLength);
    const deferred = this.vm.newPromise();
    this.lastSequence += 1;
    this.pending.set(this.lastSequence, deferred);
    this.options.sender.send({
      kind: "call",
      sequence: this.lastSequence,
      function: hostFunction,
      ...("text" in payload ? { arguments: payload.text } : { problem: payload.problem }),
    });
    // The engine copies the promise handle and disposes this one; `deferred` keeps its resolvers.
    return deferred.handle;
  }

  /** `rawLog(line)`: sends the line while output is within its limit, then one truncated note. */
  private log(lineHandle?: QuickJSHandle): undefined {
    try {
      const line = readGuestString(this.vm, lineHandle, this.options.limits.outputBytes);
      if (this.isOutputClosed || !("text" in line)) {
        return undefined;
      }
      const remaining =
        this.options.limits.outputBytes - this.outputBytes - OUTPUT_LINE_OVERHEAD_BYTES;
      const { text, truncated } = cutToBytes(line.text, remaining);
      this.outputBytes += Buffer.byteLength(text, "utf8") + OUTPUT_LINE_OVERHEAD_BYTES;
      this.isOutputClosed = truncated;
      this.options.sender.send({ kind: "output", text, truncated });
    } catch {
      // The engine out of memory, or the channel closed: the line is lost, the script goes on.
    }
    return undefined;
  }
}

/** Resolves or rejects one call's promise. */
function settleDeferred(
  deferred: QuickJSDeferredPromise,
  prelude: GuestPrelude,
  answer: AnswerMessage,
): void {
  if (!answer.ok) {
    const error = prelude.fail(answer.code, answer.message, answer.untrusted?.message);
    deferred.reject(error);
    error.dispose();
    return;
  }
  const decoded = prelude.decode(answer.value);
  if ("error" in decoded) {
    // The value was too deep or too large for the engine's own limits.
    deferred.reject(decoded.error);
    decoded.error.dispose();
    return;
  }
  deferred.resolve(decoded.value);
  decoded.value.dispose();
}
