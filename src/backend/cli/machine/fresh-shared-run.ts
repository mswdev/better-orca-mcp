/**
 * One run of a task at a time, shared only by the callers that asked before it started. The
 * machine CLI lists Orca's saved environments through it: however many calls resolve their
 * targets at once, at most one `environment list` runs in this process and at most one more
 * waits to start (an operator's `pair` command is a process of its own, with a listing of its
 * own), and no caller gets a listing that began before it asked, so a pairing removed or added
 * before a call arrives is never missed by that call.
 */

/** One run of the task and the callers waiting for it. */
class SharedRun<Value> {
  /** Callers still waiting for this run. A caller whose signal aborts leaves. */
  callers = 0;
  /** Settles with the task's outcome once the run has started and ended. */
  readonly outcome: Promise<Value>;
  /** Settles {@link outcome} as the task settles. */
  private settleWith!: (task: Promise<Value>) => void;

  constructor() {
    this.outcome = new Promise<Value>((resolve) => {
      this.settleWith = resolve;
    });
    // A run whose callers have all left still ends, and then nobody reads its failure.
    this.outcome.catch(() => undefined);
  }

  /**
   * Starts the run.
   *
   * @param task - The task, already started; the run settles as it does.
   */
  start(task: Promise<Value>): void {
    this.settleWith(task);
  }
}

/**
 * Runs a task at most once at a time, and never hands a caller the outcome of a run that started
 * before the caller asked.
 *
 * - A caller shares the run that has not started yet, if there is one. Otherwise it creates one,
 *   which starts on a later turn of the event loop, so callers that ask in the same turn share it.
 * - A run that has started is never joined: callers that ask while it runs share the next run,
 *   which starts when it ends. So at most one run is running and at most one is waiting.
 * - No finished run is reused: a caller that asks when none is running or waiting starts a new one.
 * - A failed run fails each caller that shared it; the next run starts fresh.
 * - A caller whose signal aborts leaves its run. A running run goes on to its end for the others,
 *   or for nobody (its process is not stopped, so the next run never overlaps it). A run waiting
 *   to start whose callers have all left never starts.
 */
export class FreshSharedRun<Value> {
  /** The run that has started and not ended. */
  private running: SharedRun<Value> | undefined;
  /** The run that has not started: a caller that asks now shares it. */
  private waiting: SharedRun<Value> | undefined;

  /**
   * @param task - What one run does. It is never told that callers left.
   * @param cancelled - Builds the error a caller gets when its signal aborts.
   */
  constructor(
    private readonly task: () => Promise<Value>,
    private readonly cancelled: () => Error,
  ) {}

  /**
   * Waits for the outcome of a run that starts after this call.
   *
   * @param signal - Aborting it gives up this caller's place, and nobody else's.
   * @returns The value of the run this caller shared.
   * @throws Whatever that run's task threw, to every caller that shared it; the `cancelled` error
   *   when the signal is aborted first.
   */
  async join(signal?: AbortSignal): Promise<Value> {
    if (signal?.aborted === true) {
      throw this.cancelled();
    }
    const run = this.runToJoin();
    run.callers += 1;
    return await this.waitFor(run, signal);
  }

  /** The waiting run, created and scheduled when there is none. */
  private runToJoin(): SharedRun<Value> {
    if (this.waiting !== undefined) {
      return this.waiting;
    }
    const run = new SharedRun<Value>();
    this.waiting = run;
    if (this.running === undefined) {
      this.scheduleStart(run);
    }
    return run;
  }

  /** Starts the waiting run on a later turn, so callers that ask in this turn share it. */
  private scheduleStart(run: SharedRun<Value>): void {
    setImmediate(() => this.start(run));
  }

  /** Starts the waiting run, unless every caller has left it. */
  private start(run: SharedRun<Value>): void {
    this.waiting = undefined;
    if (run.callers === 0) {
      return;
    }
    this.running = run;
    run.start(this.runTask());
  }

  /** The running run ended: the waiting one, if any, starts on a later turn. */
  private end(): void {
    this.running = undefined;
    if (this.waiting !== undefined) {
      this.scheduleStart(this.waiting);
    }
  }

  /** Runs the task, turning a synchronous throw into a failed run, and ends the run after it. */
  private async runTask(): Promise<Value> {
    try {
      return await this.task();
    } finally {
      this.end();
    }
  }

  /** The run's outcome, or the `cancelled` error when the signal aborts first. */
  private async waitFor(run: SharedRun<Value>, signal: AbortSignal | undefined): Promise<Value> {
    if (signal === undefined) {
      return await run.outcome;
    }
    return await new Promise<Value>((resolve, reject) => {
      const leave = () => {
        run.callers -= 1;
        reject(this.cancelled());
      };
      signal.addEventListener("abort", leave, { once: true });
      void run.outcome.then(resolve, reject).finally(() => {
        signal.removeEventListener("abort", leave);
      });
    });
  }
}
