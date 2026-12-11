/**
 * Starts sandbox workers from source in tests: the worker entry point is TypeScript, so the
 * thread loads it through tsx. The product starts the built `sandbox-worker.js` instead.
 */
import { createWorkerLauncher } from "../../sandbox/engine/worker-launcher.js";

/** The worker's entry point in the source tree. */
export const SOURCE_WORKER_ENTRY = new URL("../../sandbox/worker/entry.ts", import.meta.url);

/** A launcher for workers from source. */
export const sourceWorkerLauncher = createWorkerLauncher(SOURCE_WORKER_ENTRY, ["--import", "tsx"]);
