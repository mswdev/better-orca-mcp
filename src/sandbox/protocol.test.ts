import { describe, expect, it } from "vitest";
import { DEFAULT_WORKER_LIMITS } from "../test-support/sandbox/in-process.js";
import { compileQuickJSModule } from "./engine/wasm-module.js";
import {
  createStopSignal,
  isSandboxWorkerData,
  isStopRequested,
  requestStop,
  SANDBOX_WORKER_MARK,
} from "./protocol.js";

describe("isSandboxWorkerData", () => {
  it("accepts the data the engine sends, and nothing else", async () => {
    const data = {
      mark: SANDBOX_WORKER_MARK,
      script: "return 1",
      wasmModule: await compileQuickJSModule(),
      stopSignal: createStopSignal(),
      limits: DEFAULT_WORKER_LIMITS,
    };

    expect(isSandboxWorkerData(data)).toBe(true);
    expect(isSandboxWorkerData(null)).toBe(false);
    expect(isSandboxWorkerData("data")).toBe(false);
    expect(isSandboxWorkerData({ ...data, mark: "other" })).toBe(false);
    expect(isSandboxWorkerData({ ...data, script: 1 })).toBe(false);
    expect(isSandboxWorkerData({ ...data, wasmModule: {} })).toBe(false);
    expect(isSandboxWorkerData({ ...data, stopSignal: new ArrayBuffer(4) })).toBe(false);
    expect(isSandboxWorkerData({ ...data, limits: null })).toBe(false);
    expect(isSandboxWorkerData({ ...data, limits: "limits" })).toBe(false);
  });
});

describe("the stop signal", () => {
  it("starts clear and stays set once stopped", () => {
    const signal = createStopSignal();
    const view = new Int32Array(signal);

    expect(isStopRequested(view)).toBe(false);
    requestStop(signal);
    requestStop(signal);
    expect(isStopRequested(view)).toBe(true);
  });
});
