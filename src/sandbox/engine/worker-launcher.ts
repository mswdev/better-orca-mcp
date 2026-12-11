/**
 * Starts the worker thread one script runs in. The thread gets an empty environment, so nothing
 * of the server's environment (tokens included) is in it; its stack and heap are capped; and its
 * standard output and error are read and dropped, so nothing it prints reaches the server's own
 * output, which carries the MCP protocol over stdio.
 */
import { Worker } from "node:worker_threads";
import { WORKER_HEAP_MEBIBYTES, WORKER_STACK_MEBIBYTES } from "../limits.js";
import type { HostMessage, SandboxWorkerData } from "../protocol.js";

/** The server's handle on one sandbox worker: the parts of a `Worker` the run uses. */
export interface SandboxWorkerHandle {
  postMessage(message: HostMessage): void;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (exitCode: number) => void): unknown;
  /** Ends the thread at once, wherever it is. */
  terminate(): Promise<number>;
}

/** Starts a worker for one script. */
export type WorkerLauncher = (data: SandboxWorkerData) => SandboxWorkerHandle;

/**
 * The built worker entry point (`sandbox-worker.js`), which the build writes beside the server's
 * own entry point. Code bundled into `index.js` resolves it next to that file.
 */
export const SANDBOX_WORKER_URL = new URL("./sandbox-worker.js", import.meta.url);

/**
 * A launcher for workers from one entry point.
 *
 * @param entry - The worker's entry point.
 * @param execArgv - Node options for the thread; none by default, so it does not inherit the
 *   server's.
 * @returns The launcher.
 */
export function createWorkerLauncher(entry: URL, execArgv: readonly string[] = []): WorkerLauncher {
  return (data) => {
    const worker = new Worker(entry, {
      workerData: data,
      execArgv: [...execArgv],
      env: {},
      stdout: true,
      stderr: true,
      resourceLimits: {
        stackSizeMb: WORKER_STACK_MEBIBYTES,
        maxOldGenerationSizeMb: WORKER_HEAP_MEBIBYTES,
      },
    });
    worker.stdout.resume();
    worker.stderr.resume();
    return worker;
  };
}
