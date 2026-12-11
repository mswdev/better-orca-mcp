/**
 * Runs one script in one QuickJS runtime and reports how it ended. The session makes the runtime
 * (with the stack limit and an interrupt handler that asks whether the server has stopped the
 * run, so a loop that never yields stops too), the context, the raw host functions and the
 * prelude; checks the global object; and disposes all of it on every path.
 */
import type { QuickJSContext, QuickJSRuntime, QuickJSWASMModule } from "quickjs-emscripten-core";
import type { GuestOutcome, WorkerLimits } from "../protocol.js";
import { GuestCalls } from "./guest-calls.js";
import { hasOnlyAllowedGlobals } from "./guest-globals.js";
import { GuestPrelude } from "./guest-prelude.js";
import { type GuestChannel, GuestScript } from "./guest-script.js";
import { crashCause } from "./guest-strings.js";

/** What a session runs with. */
export interface GuestSessionOptions {
  /** The engine; only `newRuntime` is used, so a test can pass a leak-checking wrapper. */
  readonly quickjs: Pick<QuickJSWASMModule, "newRuntime">;
  readonly channel: GuestChannel;
  /** Whether the server has stopped the run; the engine's interrupt handler asks it too. */
  readonly shouldStop: () => boolean;
  readonly limits: WorkerLimits;
}

const SETUP_FAILED: GuestOutcome = { status: "setup_failed" };

/**
 * Runs a script to its end. Never rejects: an engine that breaks under the script is reported as
 * `crashed`, and the worker is discarded after it. Once the server stops the run, the worker only
 * has to end quickly: the server keeps its own reason, whatever the worker reports after.
 *
 * @param script - The script.
 * @param options - The engine, the channel to the server, the stop check and the limits.
 * @returns How the script ended.
 */
export async function runGuestScript(
  script: string,
  options: GuestSessionOptions,
): Promise<GuestOutcome> {
  let session: GuestSession | undefined;
  try {
    session = new GuestSession(options);
    return await session.run(script);
  } catch (error) {
    return { status: "crashed", cause: crashCause(error) };
  } finally {
    session?.dispose();
  }
}

/** One runtime, one context, the raw host functions, the prelude and the script. */
class GuestSession {
  private readonly runtime: QuickJSRuntime;
  private readonly vm: QuickJSContext;
  private readonly calls: GuestCalls;
  private prelude: GuestPrelude | undefined;
  private script: GuestScript | undefined;

  constructor(private readonly options: GuestSessionOptions) {
    this.runtime = options.quickjs.newRuntime();
    this.runtime.setMaxStackSize(options.limits.stackBytes);
    this.runtime.setInterruptHandler(() => options.shouldStop());
    this.vm = this.runtime.newContext();
    this.calls = new GuestCalls(this.vm, { sender: options.channel, limits: options.limits });
  }

  /** Sets up the globals, then runs the script. */
  async run(script: string): Promise<GuestOutcome> {
    const prelude = this.setUp();
    if (prelude === undefined) {
      return SETUP_FAILED;
    }
    this.script = new GuestScript({
      ...this.options,
      jobs: this.runtime,
      vm: this.vm,
      calls: this.calls,
      prelude,
    });
    return this.script.run(script);
  }

  /**
   * Disposes everything the session made, in reverse order. A crashed engine may refuse; the
   * worker is discarded anyway, and with it the whole WebAssembly memory.
   */
  dispose(): void {
    try {
      this.calls.dispose();
      this.script?.dispose();
      this.prelude?.dispose();
      this.vm.dispose();
      this.runtime.dispose();
    } catch {
      // The engine broke under the script; nothing more can be freed from inside it.
    }
  }

  /** Installs the prelude and checks the global object; `undefined` when either fails. */
  private setUp(): GuestPrelude | undefined {
    const hooks = this.calls.createHooks();
    this.prelude = GuestPrelude.install(this.vm, hooks, this.options.limits.outputBytes);
    hooks.rawCall.dispose();
    hooks.rawLog.dispose();
    const names = this.prelude?.globalNames() ?? [];
    return hasOnlyAllowedGlobals(names) ? this.prelude : undefined;
  }
}
