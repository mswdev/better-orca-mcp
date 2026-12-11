/**
 * Helpers for running the worker's side of the sandbox in the test process: a leak-checking
 * engine (the debug build, whose leak sanitizer reports any memory a run leaves behind), the
 * release engine with a memory limit, and a stand-in for the channel to the server.
 */
import DEBUG_SYNC_EXPORTS from "@jitl/quickjs-wasmfile-debug-sync";
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSRuntime,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
  type RuntimeOptions,
  TestQuickJSWASMModule,
} from "quickjs-emscripten-core";
import { compileQuickJSModule } from "../../sandbox/engine/wasm-module.js";
import {
  MAX_ARGUMENT_BYTES,
  MAX_HOST_CALLS,
  MAX_OUTPUT_BYTES,
  MAX_RESULT_BYTES,
  MAX_STACK_BYTES,
  MEMORY_LIMIT_BYTES,
} from "../../sandbox/limits.js";
import type {
  GuestCallMessage,
  GuestOutcome,
  HostMessage,
  WorkerLimits,
  WorkerMessage,
} from "../../sandbox/protocol.js";
import type { GuestChannel } from "../../sandbox/worker/guest-script.js";
import { type GuestSessionOptions, runGuestScript } from "../../sandbox/worker/guest-session.js";
import { Inbox } from "../../sandbox/worker/inbox.js";
import { createSandboxQuickJS } from "../../sandbox/worker/sandbox-quickjs.js";

/** The worker limits the server would send with the default limits. */
export const DEFAULT_WORKER_LIMITS: WorkerLimits = {
  memoryBytes: MEMORY_LIMIT_BYTES,
  stackBytes: MAX_STACK_BYTES,
  argumentLength: MAX_ARGUMENT_BYTES,
  resultLength: MAX_RESULT_BYTES,
  outputBytes: MAX_OUTPUT_BYTES,
  hostCalls: MAX_HOST_CALLS,
};

/**
 * The debug build, wrapped so a test can tell whether a run left anything behind. A runtime that
 * still holds an object when it is disposed aborts (QuickJS asserts its object list is empty) and
 * stays alive, and the build's leak sanitizer reports any memory not freed. (The library's own
 * `TestQuickJSWASMModule` keeps disposed runtimes in its list in 0.32.0, so it is not used for
 * that check.)
 */
export class LeakCheckedQuickJS implements Pick<QuickJSWASMModule, "newRuntime"> {
  private readonly runtimes: QuickJSRuntime[] = [];

  private constructor(private readonly module: TestQuickJSWASMModule) {}

  /** Loads the debug build. */
  static async create(): Promise<LeakCheckedQuickJS> {
    // The typings describe the CommonJS build; Node's ESM import gives the variant itself.
    const variant = DEBUG_SYNC_EXPORTS as unknown as QuickJSSyncVariant;
    const module = await newQuickJSWASMModuleFromVariant(variant);
    return new LeakCheckedQuickJS(new TestQuickJSWASMModule(module));
  }

  newRuntime(options?: RuntimeOptions): QuickJSRuntime {
    const runtime = this.module.newRuntime(options);
    this.runtimes.push(runtime);
    return runtime;
  }

  /** Throws when a runtime was not disposed or the leak sanitizer finds memory not freed. */
  assertNoMemoryAllocated(): void {
    const alive = this.runtimes.filter((runtime) => runtime.alive).length;
    if (alive > 0) {
      throw new Error(`${alive} runtimes were not disposed`);
    }
    if (this.module.getFFI().QTS_RecoverableLeakCheck() !== 0) {
      throw new Error("The leak sanitizer found memory that was not freed");
    }
  }
}

/** The release build as a worker makes it, with a memory limit. */
export async function newReleaseQuickJS(
  memoryBytes = MEMORY_LIMIT_BYTES,
): Promise<QuickJSWASMModule> {
  return createSandboxQuickJS(await compileQuickJSModule(), memoryBytes);
}

/** What the stand-in server does with each message the guest sends. */
export type ChannelReaction = (message: WorkerMessage, channel: FakeGuestChannel) => void;

/** A stand-in for the server end of the channel: it records messages and answers as told. */
export class FakeGuestChannel implements GuestChannel {
  readonly sent: WorkerMessage[] = [];
  private readonly inbox = new Inbox<HostMessage>();

  constructor(private readonly react: ChannelReaction = () => undefined) {}

  /** The calls the guest sent. */
  get calls(): GuestCallMessage[] {
    return this.sent.filter((message): message is GuestCallMessage => message.kind === "call");
  }

  /** The output lines the guest sent. */
  get lines(): string[] {
    return this.sent.flatMap((message) => (message.kind === "output" ? [message.text] : []));
  }

  send(message: WorkerMessage): void {
    this.sent.push(message);
    this.react(message, this);
  }

  next(): Promise<HostMessage> {
    return this.inbox.next();
  }

  /** Hands the guest a message from the server. */
  deliver(message: HostMessage): void {
    this.inbox.push(message);
  }
}

/** Answers every call with its own arguments, as JSON. */
export const ECHO_CALLS: ChannelReaction = (message, channel) => {
  if (message.kind === "call") {
    const value = message.arguments ?? "null";
    channel.deliver({ kind: "answer", sequence: message.sequence, ok: true, value });
  }
};

/** Options for one in-process run; anything left out gets a default. */
export interface InProcessRun {
  readonly quickjs: GuestSessionOptions["quickjs"];
  readonly channel?: FakeGuestChannel;
  readonly shouldStop?: () => boolean;
  readonly limits?: Partial<WorkerLimits>;
}

/** Runs a script as a worker would, in this process. */
export function runInProcess(script: string, run: InProcessRun): Promise<GuestOutcome> {
  return runGuestScript(script, {
    quickjs: run.quickjs,
    channel: run.channel ?? new FakeGuestChannel(ECHO_CALLS),
    shouldStop: run.shouldStop ?? (() => false),
    limits: { ...DEFAULT_WORKER_LIMITS, ...run.limits },
  });
}
