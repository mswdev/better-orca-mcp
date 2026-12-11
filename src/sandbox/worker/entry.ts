/**
 * The entry point of a sandbox worker thread, built as its own file (`sandbox-worker.js`) beside
 * the server's entry point. Started any other way it does nothing.
 */
import { parentPort, workerData } from "node:worker_threads";
import { startSandboxWorker } from "./sandbox-worker.js";

void startSandboxWorker(parentPort, workerData);
