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

/** Where a worker starts from, and the Node options it needs to load that file. */
export interface WorkerEntry {
  readonly url: URL;
  readonly execArgv: readonly string[];
}

/** Node options that load a TypeScript entry point, for a server run from source. */
const SOURCE_EXEC_ARGV = ["--import", "tsx"];

/**
 * The worker's entry point for the module that starts it. Built, the engine is bundled into
 * `index.js` and the build writes `sandbox-worker.js` beside it. Run from source (development and
 * the integration harness, through tsx), the module is `worker-launcher.ts` and the worker's
 * TypeScript entry point is loaded through tsx the same way.
 *
 * @param moduleUrl - The URL of the module that starts workers.
 * @returns The entry point and the Node options for the thread.
 */
export function workerEntryFor(moduleUrl: string): WorkerEntry {
  if (moduleUrl.endsWith(".ts")) {
    return { url: new URL("../worker/entry.ts", moduleUrl), execArgv: SOURCE_EXEC_ARGV };
  }
  return { url: new URL("./sandbox-worker.js", moduleUrl), execArgv: [] };
}

/** The worker's entry point for this server, built or from source. */
export const SANDBOX_WORKER_ENTRY = workerEntryFor(import.meta.url);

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
