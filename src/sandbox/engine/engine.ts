/**
 * The sandbox engine: runs one model-written script in QuickJS, compiled to WebAssembly, in a
 * worker thread of its own, against the four host functions of a {@link SandboxHost}, and returns
 * the script's result with a record of every host call it asked for.
 *
 * The script is hostile input. Its world is the ECMAScript standard library, `orca` and
 * `console.log` (see `worker/guest-globals.ts`); values cross only as bounded JSON data; and every
 * limit in `limits.ts` holds on every path.
 */
import type { SandboxHost } from "../host.js";
import { resolveSandboxLimits, type SandboxLimits } from "../limits.js";
import { failedBeforeStart, type SandboxRunResult } from "./run-result.js";
import { runScript } from "./script-run.js";
import { type ScriptSlots, SERVER_SCRIPT_SLOTS } from "./script-slots.js";
import { loadQuickJSModule, type WasmModuleLoader } from "./wasm-module.js";
import {
  createWorkerLauncher,
  SANDBOX_WORKER_ENTRY,
  type WorkerLauncher,
} from "./worker-launcher.js";

/** How an engine is built; every option has a default for the server. */
export interface SandboxEngineOptions {
  /** Limits to lower for this engine; see `resolveSandboxLimits`. */
  readonly limits?: Partial<SandboxLimits>;
  /** Starts a worker; by default from the built `sandbox-worker.js`. */
  readonly launcher?: WorkerLauncher;
  /** The slots this engine's scripts take; by default the server's shared slots. */
  readonly slots?: ScriptSlots;
  /** Gives the compiled QuickJS module; by default compiled once from the installed package. */
  readonly loadWasmModule?: WasmModuleLoader;
}

/** Runs scripts, one worker and one engine memory each. */
export class SandboxEngine {
  /** The limits every script of this engine runs under. */
  readonly limits: SandboxLimits;
  private readonly launcher: WorkerLauncher;
  private readonly slots: ScriptSlots;
  private readonly loadWasmModule: WasmModuleLoader;

  /**
   * @param options - Lowered limits, and seams for tests.
   * @throws SandboxLimitError when a limit is raised or not a positive integer.
   */
  constructor(options: SandboxEngineOptions = {}) {
    this.limits = resolveSandboxLimits(options.limits);
    this.launcher =
      options.launcher ??
      createWorkerLauncher(SANDBOX_WORKER_ENTRY.url, SANDBOX_WORKER_ENTRY.execArgv);
    this.slots = options.slots ?? SERVER_SCRIPT_SLOTS;
    this.loadWasmModule = options.loadWasmModule ?? loadQuickJSModule;
  }

  /**
   * Runs one script. The script is the body of an async function: it may `await`, and what it
   * `return`s is the result. Never rejects.
   *
   * @param script - The script, as the client sent it.
   * @param host - The four functions the script may call.
   * @param signal - Cancels the run; the result then reports `cancelled`.
   * @returns The outcome, the record of host calls, the output and the duration.
   * @example
   * const result = await engine.run("return (await orca.targets()).length", host);
   */
  async run(script: string, host: SandboxHost, signal?: AbortSignal): Promise<SandboxRunResult> {
    if (Buffer.byteLength(script, "utf8") > this.limits.scriptBytes) {
      return failedBeforeStart("script_too_large");
    }
    if (signal?.aborted === true) {
      return failedBeforeStart("cancelled");
    }
    if (!this.slots.tryAcquire()) {
      return failedBeforeStart("busy");
    }
    try {
      return await this.runInSlot(script, host, signal);
    } finally {
      this.slots.release();
    }
  }

  /** Loads the module and runs the script, holding a slot. */
  private async runInSlot(
    script: string,
    host: SandboxHost,
    signal: AbortSignal | undefined,
  ): Promise<SandboxRunResult> {
    let wasmModule: WebAssembly.Module;
    try {
      wasmModule = await this.loadWasmModule();
    } catch {
      return failedBeforeStart("sandbox_unavailable");
    }
    const { limits, launcher } = this;
    return runScript({ script, host, limits, wasmModule, launcher, ...(signal ? { signal } : {}) });
  }
}
