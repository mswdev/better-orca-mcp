/**
 * One run of one script, as the server sees it. The server is the authority: it keeps the call
 * record, the deadline and the call limit, and once it stops a run the stop holds whatever the
 * worker reports after. Stopping raises the shared stop word (the engine's interrupt handler reads
 * it, so even a loop that never yields stops), aborts the host calls in flight, wakes the worker,
 * and terminates it if it has not finished within {@link STOP_GRACE_MS}.
 */
import type { SandboxHost } from "../host.js";
import { type SandboxLimits, STOP_GRACE_MS } from "../limits.js";
import {
  type AnswerMessage,
  createStopSignal,
  type GuestCallMessage,
  requestStop,
  SANDBOX_WORKER_MARK,
  type SandboxWorkerData,
} from "../protocol.js";
import { CallLedger, type CallRequestEntry, type HostCallError } from "./call-ledger.js";
import { callHost, deliverAnswer, type HostCallRequest, readGuestCall } from "./host-dispatch.js";
import { RunOutput } from "./run-output.js";
import {
  failure,
  outcomeOfGuest,
  type SandboxOutcome,
  type SandboxRunResult,
} from "./run-result.js";
import type { SandboxWorkerHandle, WorkerLauncher } from "./worker-launcher.js";
import { WorkerMessageReader } from "./worker-messages.js";

/** What one run needs. */
export interface ScriptRunOptions {
  readonly script: string;
  readonly host: SandboxHost;
  readonly limits: SandboxLimits;
  /** The compiled QuickJS module. */
  readonly wasmModule: WebAssembly.Module;
  readonly launcher: WorkerLauncher;
  /** Cancels the run. */
  readonly signal?: AbortSignal;
}

/** The error code Node gives a worker that ran out of its heap. */
const WORKER_OUT_OF_MEMORY = "ERR_WORKER_OUT_OF_MEMORY";

/** A call asked for after the run was stopped, or still waiting for its turn when it ended. */
const STOPPED_REFUSAL: HostCallError = {
  code: "script_stopped",
  message: "The script ended before this call could run.",
};

/** The call past the limit. */
const CALL_LIMIT_REFUSAL: HostCallError = {
  code: "host_call_limit",
  message: "The script asked for more calls than the sandbox allows.",
};

/** A call the host is to be asked, now or when its turn comes. */
interface HostCallJob {
  readonly entry: CallRequestEntry;
  readonly request: HostCallRequest;
}

/**
 * Runs one script in a new worker and resolves with how it ended. Never rejects.
 *
 * @param options - The script, the host, the limits, the module and how to start the worker.
 * @returns The run's result.
 */
export function runScript(options: ScriptRunOptions): Promise<SandboxRunResult> {
  return new ScriptRun(options).start();
}

/** The state of one run. */
class ScriptRun {
  private readonly startedAt = performance.now();
  private readonly ledger = new CallLedger(() => this.elapsedMs());
  private readonly output: RunOutput;
  private readonly reader: WorkerMessageReader;
  private readonly hostCalls = new AbortController();
  private readonly stopSignal = createStopSignal();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly done: Promise<SandboxRunResult>;
  // Set by the promise executor in the constructor, which runs before the constructor returns.
  private resolveDone!: (result: SandboxRunResult) => void;
  private worker: SandboxWorkerHandle | undefined;
  private stopOutcome: SandboxOutcome | undefined;
  /** Calls waiting for their turn, oldest first. */
  private readonly waiting: HostCallJob[] = [];
  /** Calls the host has been asked and has not answered. */
  private inFlight = 0;
  private result: SandboxRunResult | undefined;
  private readonly onAbort = (): void => this.stop(failure("cancelled"));

  constructor(private readonly options: ScriptRunOptions) {
    this.output = new RunOutput(options.limits.outputBytes);
    this.reader = new WorkerMessageReader({
      argumentLength: options.limits.argumentBytes,
      resultLength: options.limits.resultBytes,
      lineLength: options.limits.outputBytes,
    });
    this.done = new Promise((resolve) => {
      this.resolveDone = resolve;
    });
  }

  /** Starts the worker, the deadline and the cancel listener. */
  start(): Promise<SandboxRunResult> {
    try {
      this.worker = this.options.launcher(this.workerData());
    } catch {
      this.complete(failure("sandbox_unavailable"));
      return this.done;
    }
    this.listen(this.worker);
    const deadline = setTimeout(
      () => this.stop(failure("deadline")),
      this.options.limits.wallTimeMs,
    );
    this.timers.push(deadline);
    this.options.signal?.addEventListener("abort", this.onAbort, { once: true });
    if (this.options.signal?.aborted === true) {
      this.onAbort();
    }
    return this.done;
  }

  /** What the worker starts from. */
  private workerData(): SandboxWorkerData {
    const { limits } = this.options;
    return {
      mark: SANDBOX_WORKER_MARK,
      script: this.options.script,
      wasmModule: this.options.wasmModule,
      stopSignal: this.stopSignal,
      limits: {
        memoryBytes: limits.memoryBytes,
        stackBytes: limits.stackBytes,
        argumentLength: limits.argumentBytes,
        resultLength: limits.resultBytes,
        outputBytes: limits.outputBytes,
        hostCalls: limits.hostCalls,
      },
    };
  }

  /** Listens to the worker. An exit before `finished` keeps the stop's reason, or is a failure. */
  private listen(worker: SandboxWorkerHandle): void {
    worker.on("message", (message) => this.onMessage(message));
    worker.on("error", (error) => this.onWorkerError(error));
    worker.on("exit", () => this.complete(this.stopOutcome ?? failure("sandbox_failed")));
  }

  /** Checks and applies one message; a message that breaks the protocol stops the run. */
  private onMessage(raw: unknown): void {
    if (this.result !== undefined) {
      return;
    }
    const message = this.reader.read(raw);
    if (message === undefined) {
      this.stop(failure("sandbox_failed"));
      return;
    }
    if (message.kind === "call") {
      this.onCall(message);
      return;
    }
    if (message.kind === "output") {
      this.output.add(message.text, message.truncated);
      return;
    }
    this.complete(this.stopOutcome ?? outcomeOfGuest(message.outcome, this.options.limits));
  }

  /** The worker thread failed: out of heap, or anything else. */
  private onWorkerError(error: Error): void {
    const code = (error as { code?: unknown }).code;
    const outcome = failure(code === WORKER_OUT_OF_MEMORY ? "memory_limit" : "sandbox_failed");
    this.complete(this.stopOutcome ?? outcome);
  }

  /**
   * Records a call, then refuses it or asks the host. The worker numbers calls from 1 and sends at
   * most one past the limit; a call out of order or beyond that breaks the protocol and is not
   * recorded, so the record stays bounded.
   */
  private onCall(message: GuestCallMessage): void {
    const isExpected = message.sequence === this.ledger.size + 1;
    if (!isExpected || message.sequence > this.options.limits.hostCalls + 1) {
      this.stop(failure("sandbox_failed"));
      return;
    }
    const call = readGuestCall(message, this.options.limits);
    const runRefusal = this.runRefusal();
    if (runRefusal !== undefined) {
      this.refuse(call.entry, runRefusal);
      return;
    }
    if ("refusal" in call) {
      this.refuse(call.entry, call.refusal);
      return;
    }
    this.enqueue(call);
  }

  /** Why the run takes no more calls, if it does not: it was stopped, or the limit is reached. */
  private runRefusal(): HostCallError | undefined {
    if (this.stopOutcome !== undefined) {
      return STOPPED_REFUSAL;
    }
    return this.ledger.size >= this.options.limits.hostCalls ? CALL_LIMIT_REFUSAL : undefined;
  }

  /** Records a refused call and tells the script; the call past the limit stops the run. */
  private refuse(entry: CallRequestEntry, refusal: HostCallError): void {
    this.ledger.refuse(entry, refusal);
    this.answer({ kind: "answer", sequence: entry.sequence, ok: false, ...refusal });
    if (refusal === CALL_LIMIT_REFUSAL) {
      this.stop(failure("host_call_limit"));
    }
  }

  /** Asks the host now while fewer calls than the limit run, or queues the call for its turn. */
  private enqueue(job: HostCallJob): void {
    if (this.inFlight < this.options.limits.hostCallsInFlight) {
      this.ledger.open(job.entry);
      void this.dispatch(job);
      return;
    }
    this.ledger.queue(job.entry);
    this.waiting.push(job);
  }

  /** Asks the host, then records the end of the call, answers the script and starts the next. */
  private async dispatch(job: HostCallJob): Promise<void> {
    this.inFlight += 1;
    const context = { signal: this.hostCalls.signal, remainingMs: this.remainingMs() };
    const answer = await callHost(this.options.host, job.request, context);
    this.inFlight -= 1;
    if (this.stopOutcome !== undefined || this.result !== undefined) {
      // The record holds from the moment the run stopped: a call that had not finished then is
      // reported as running, even when the host answers (or gives up on the abort) a little later,
      // and no waiting call starts.
      return;
    }
    const delivery = deliverAnswer(answer, this.options.limits);
    this.ledger.close(job.entry.sequence, delivery.end);
    this.answer({ kind: "answer", sequence: job.entry.sequence, ...delivery.reply });
    this.startNext();
  }

  /** Starts the call that has waited longest, if any. */
  private startNext(): void {
    const next = this.waiting.shift();
    if (next === undefined) {
      return;
    }
    this.ledger.start(next.entry.sequence);
    void this.dispatch(next);
  }

  /** Sends an answer while the script may still use it. */
  private answer(message: AnswerMessage): void {
    if (this.stopOutcome === undefined) {
      this.worker?.postMessage(message);
    }
  }

  /** Stops the run for a reason that holds whatever the worker reports after. */
  private stop(outcome: SandboxOutcome): void {
    if (this.stopOutcome !== undefined || this.result !== undefined) {
      return;
    }
    this.stopOutcome = outcome;
    requestStop(this.stopSignal);
    this.hostCalls.abort();
    this.worker?.postMessage({ kind: "stop" });
    this.timers.push(setTimeout(() => this.complete(outcome), STOP_GRACE_MS));
  }

  /** Takes the result once, then ends the worker and resolves when the thread is gone. */
  private complete(outcome: SandboxOutcome): void {
    if (this.result !== undefined) {
      return;
    }
    this.result = {
      outcome,
      calls: this.ledger.records(STOPPED_REFUSAL),
      output: this.output.snapshot(),
      durationMs: this.elapsedMs(),
    };
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.hostCalls.abort();
    this.options.signal?.removeEventListener("abort", this.onAbort);
    void this.release(this.result);
  }

  /** Terminates the worker (a no-op once it has exited) and hands out the result. */
  private async release(result: SandboxRunResult): Promise<void> {
    await this.worker?.terminate().catch(() => undefined);
    this.resolveDone(result);
  }

  /** Milliseconds since the run started. */
  private elapsedMs(): number {
    return performance.now() - this.startedAt;
  }

  /** Milliseconds left before the deadline. */
  private remainingMs(): number {
    return Math.max(0, this.options.limits.wallTimeMs - this.elapsedMs());
  }
}
