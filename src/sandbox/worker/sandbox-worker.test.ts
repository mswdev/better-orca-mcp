import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_WORKER_LIMITS } from "../../test-support/sandbox/in-process.js";
import { compileQuickJSModule } from "../engine/wasm-module.js";
import {
  createStopSignal,
  type HostMessage,
  SANDBOX_WORKER_MARK,
  type SandboxWorkerData,
  type WorkerMessage,
} from "../protocol.js";
import { WASM } from "../wasm-api.js";
import { type SandboxWorkerPort, startSandboxWorker } from "./sandbox-worker.js";

/** The smallest valid WebAssembly module: the magic number and version 1, nothing else. */
const EMPTY_WASM_MODULE = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

/** A stand-in for `parentPort` that answers every call with its own arguments. */
class FakePort implements SandboxWorkerPort {
  readonly posted: WorkerMessage[] = [];
  isUnreferenced = false;
  private listener: ((message: HostMessage) => void) | undefined;

  postMessage(message: WorkerMessage): void {
    this.posted.push(message);
    if (message.kind === "call") {
      const value = message.arguments ?? "null";
      this.listener?.({ kind: "answer", sequence: message.sequence, ok: true, value });
    }
  }

  on(_event: "message", listener: (message: HostMessage) => void): void {
    this.listener = listener;
  }

  unref(): void {
    this.isUnreferenced = true;
  }
}

let quickjsModule: WebAssembly.Module;

beforeAll(async () => {
  quickjsModule = await compileQuickJSModule();
});

function workerData(script: string, wasmModule = quickjsModule): SandboxWorkerData {
  return {
    mark: SANDBOX_WORKER_MARK,
    script,
    wasmModule,
    stopSignal: createStopSignal(),
    limits: DEFAULT_WORKER_LIMITS,
  };
}

describe("startSandboxWorker", () => {
  it("does nothing on the main thread", async () => {
    await expect(startSandboxWorker(null, workerData("return 1"))).resolves.toBeUndefined();
  });

  it("does nothing when started without the engine's data", async () => {
    const port = new FakePort();

    await startSandboxWorker(port, { script: "return 1" });

    expect(port.posted).toEqual([]);
  });

  it("runs the script, reports how it ended, and lets the thread end", async () => {
    const port = new FakePort();

    await startSandboxWorker(
      port,
      workerData("console.log('hi'); return await orca.describe('x')"),
    );

    expect(port.posted).toEqual([
      { kind: "output", text: "hi", truncated: false },
      { kind: "call", sequence: 1, function: "describe", arguments: '["x"]' },
      { kind: "finished", outcome: { status: "returned", result: '["x"]' } },
    ]);
    expect(port.isUnreferenced).toBe(true);
  });

  it("reports an engine that cannot be started from the module it was given", async () => {
    const port = new FakePort();
    const notQuickJS = await WASM.compile(EMPTY_WASM_MODULE);

    await startSandboxWorker(port, workerData("return 1", notQuickJS));

    expect(port.posted).toEqual([{ kind: "finished", outcome: { status: "setup_failed" } }]);
  });
});
