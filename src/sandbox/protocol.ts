/**
 * What the server and a sandbox worker say to each other. A script runs in a worker thread of its
 * own; the server keeps the call record, the deadline and the call limit, and the worker only runs
 * the engine. Values travel as JSON text, never as objects.
 *
 * The server checks every message from a worker (`worker-messages.ts`) as hostile input: the
 * worker runs code an attacker wrote.
 */
import type { SandboxHostFunction } from "./host.js";
import { WASM } from "./wasm-api.js";

/** The longest description of a thrown error the worker sends, in UTF-16 code units. */
export const MAX_ERROR_DESCRIPTION_LENGTH = 1_000;

/** Marks the worker data this server sends, so a worker started any other way does nothing. */
export const SANDBOX_WORKER_MARK = "better-orca-mcp:sandbox-worker:1";

/** The limits the worker applies itself; the server checks the same values again. */
export interface WorkerLimits {
  /** Maximum of the WebAssembly memory, in bytes, a whole number of pages. */
  readonly memoryBytes: number;
  /** Deepest QuickJS stack, in bytes. */
  readonly stackBytes: number;
  /** Most UTF-16 code units of one call's arguments as JSON; the server checks bytes. */
  readonly argumentLength: number;
  /** Most UTF-16 code units of the result as JSON; the server checks bytes. */
  readonly resultLength: number;
  /** Most console output, in UTF-8 bytes. */
  readonly outputBytes: number;
  /**
   * Most host calls. The worker sends one call past it, which the server refuses and stops the
   * run on, and no more, so a script that calls in a loop without awaiting cannot flood the server.
   */
  readonly hostCalls: number;
}

/** Everything a worker starts from. */
export interface SandboxWorkerData {
  readonly mark: typeof SANDBOX_WORKER_MARK;
  /** The script, as the client sent it. */
  readonly script: string;
  /** The QuickJS WebAssembly module, compiled once by the server and shared with every worker. */
  readonly wasmModule: WebAssembly.Module;
  /** One 32-bit word: zero while the script may run, one once the server stops it. */
  readonly stopSignal: SharedArrayBuffer;
  readonly limits: WorkerLimits;
}

/** The index of the stop word in {@link SandboxWorkerData.stopSignal}. */
const STOP_WORD = 0;
/** The stop word once the server stops the script. Never cleared. */
const STOP_REQUESTED = 1;

/**
 * Whether a worker was given data this server built.
 *
 * @param value - The worker's `workerData`.
 * @returns True for sandbox worker data.
 */
export function isSandboxWorkerData(value: unknown): value is SandboxWorkerData {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const data = value as Partial<SandboxWorkerData>;
  return (
    data.mark === SANDBOX_WORKER_MARK &&
    typeof data.script === "string" &&
    data.wasmModule instanceof WASM.Module &&
    data.stopSignal instanceof SharedArrayBuffer &&
    typeof data.limits === "object" &&
    data.limits !== null
  );
}

/**
 * A new stop signal, shared between the server and one worker.
 *
 * @returns One zeroed 32-bit word of shared memory.
 */
export function createStopSignal(): SharedArrayBuffer {
  return new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT);
}

/**
 * Asks the worker to stop. The engine's interrupt handler reads the word, so a script that never
 * yields stops too, without waiting for the worker to read a message.
 *
 * @param signal - The run's stop signal.
 */
export function requestStop(signal: SharedArrayBuffer): void {
  Atomics.store(new Int32Array(signal), STOP_WORD, STOP_REQUESTED);
}

/**
 * Whether the server has asked the worker to stop.
 *
 * @param view - The stop signal as 32-bit words.
 * @returns True once stop was requested.
 */
export function isStopRequested(view: Int32Array): boolean {
  return Atomics.load(view, STOP_WORD) === STOP_REQUESTED;
}

/** Why the worker could not copy a call's arguments out of the engine. */
export type CallProblem = "not_data" | "too_large";

/** The script called a host function. Exactly one of `arguments` and `problem` is present. */
export interface GuestCallMessage {
  readonly kind: "call";
  /** The order the script asked in, from 1. */
  readonly sequence: number;
  readonly function: SandboxHostFunction;
  /** The arguments as a JSON array. */
  readonly arguments?: string;
  readonly problem?: CallProblem;
}

/** One `console.log` line, or the note that output went past the limit. */
export interface GuestOutputMessage {
  readonly kind: "output";
  readonly text: string;
  /** True when the worker dropped output from here on. */
  readonly truncated: boolean;
}

/** How the script ended, as the worker saw it. */
export type GuestOutcome =
  /** The script's promise fulfilled. `result` is its value as JSON; absent for `undefined`. */
  | { readonly status: "returned"; readonly result?: string }
  /** The script's value could not be copied out. */
  | { readonly status: "unreadable_result"; readonly problem: CallProblem }
  /** The script's promise rejected. `limit` names an engine limit the error reports. */
  | { readonly status: "threw"; readonly error: string; readonly limit?: "memory" | "stack" }
  /** The script did not compile. */
  | { readonly status: "syntax_error"; readonly error: string }
  /** The server asked the worker to stop. */
  | { readonly status: "stopped" }
  /** The script waits on a promise nothing can settle: no host call is in flight, no job queued. */
  | { readonly status: "unsettled" }
  /** The engine could not go on: `stack` for the thread's own stack, `engine` for anything else. */
  | { readonly status: "crashed"; readonly cause: "stack" | "engine" }
  /** The engine did not start, or its global object held a name that is not allowed. */
  | { readonly status: "setup_failed" };

/** The worker is done: the engine is disposed and the worker is about to exit. */
export interface GuestFinishedMessage {
  readonly kind: "finished";
  readonly outcome: GuestOutcome;
}

/** Any message a worker sends. */
export type WorkerMessage = GuestCallMessage | GuestOutputMessage | GuestFinishedMessage;

/** The server's answer to one call. */
export type AnswerMessage =
  | {
      readonly kind: "answer";
      readonly sequence: number;
      readonly ok: true;
      readonly value: string;
    }
  | {
      readonly kind: "answer";
      readonly sequence: number;
      readonly ok: false;
      readonly code: string;
      /** The server's own words. */
      readonly message: string;
      /** The target's own explanation, when there is one: the script sees it apart. */
      readonly untrusted?: { readonly message: string };
    };

/** Any message the server sends a worker. `stop` wakes a worker that waits for an answer. */
export type HostMessage = AnswerMessage | { readonly kind: "stop" };
