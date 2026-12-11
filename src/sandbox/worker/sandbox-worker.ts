/**
 * The body of a sandbox worker thread: it instantiates QuickJS from the module the server sent,
 * runs the one script, disposes everything and reports how the script ended. The server owns the
 * call record, the deadline and the call limit; the worker only runs the engine.
 */
import {
  type GuestOutcome,
  type HostMessage,
  isSandboxWorkerData,
  isStopRequested,
  type SandboxWorkerData,
  type WorkerMessage,
} from "../protocol.js";
import { runGuestScript } from "./guest-session.js";
import { Inbox } from "./inbox.js";
import { createSandboxQuickJS } from "./sandbox-quickjs.js";

/** The part of a worker's `parentPort` the worker uses. */
export interface SandboxWorkerPort {
  postMessage(message: WorkerMessage): void;
  on(event: "message", listener: (message: HostMessage) => void): unknown;
  /** Lets the thread end once the script is done. */
  unref(): void;
}

const SETUP_FAILED: GuestOutcome = { status: "setup_failed" };

/**
 * Runs the script the server sent and reports the outcome. Does nothing when the thread was not
 * started by the sandbox engine with its data.
 *
 * @param port - The worker's `parentPort`; `null` on the main thread.
 * @param data - The worker's `workerData`.
 * @returns When the outcome has been posted.
 */
export async function startSandboxWorker(
  port: SandboxWorkerPort | null,
  data: unknown,
): Promise<void> {
  if (port === null || !isSandboxWorkerData(data)) {
    return;
  }
  const inbox = new Inbox<HostMessage>();
  port.on("message", (message) => inbox.push(message));
  const outcome = await runWorkerScript(data, {
    send: (message) => port.postMessage(message),
    next: () => inbox.next(),
  });
  port.postMessage({ kind: "finished", outcome });
  port.unref();
}

/** Instantiates the engine and runs the script; an engine that does not start is `setup_failed`. */
async function runWorkerScript(
  data: SandboxWorkerData,
  channel: { send(message: WorkerMessage): void; next(): Promise<HostMessage> },
): Promise<GuestOutcome> {
  let quickjs: Awaited<ReturnType<typeof createSandboxQuickJS>>;
  try {
    quickjs = await createSandboxQuickJS(data.wasmModule, data.limits.memoryBytes);
  } catch {
    return SETUP_FAILED;
  }
  const stopView = new Int32Array(data.stopSignal);
  return runGuestScript(data.script, {
    quickjs,
    channel,
    shouldStop: () => isStopRequested(stopView),
    limits: data.limits,
  });
}
