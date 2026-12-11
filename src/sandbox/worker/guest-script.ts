/**
 * Compiles one script, starts it and drives it to its end: it runs the engine's jobs, settles host
 * calls as the server answers them, and reads the script's value or error out as bounded text.
 */
import type { QuickJSContext, QuickJSHandle } from "quickjs-emscripten-core";
import type { GuestOutcome, HostMessage, WorkerLimits } from "../protocol.js";
import type { GuestCalls, GuestSender } from "./guest-calls.js";
import type { GuestPrelude, HelperResult } from "./guest-prelude.js";
import { limitInDescription, readGuestString } from "./guest-strings.js";

/** How the worker talks to the server. */
export interface GuestChannel extends GuestSender {
  /** The server's next message: an answer, or `stop`. */
  next(): Promise<HostMessage>;
}

/** The runtime's job queue: what runs the script's `await`s and promise callbacks. */
export interface GuestJobs {
  /** Runs at most `maxJobsToExecute` jobs; `error` is set when a job failed in the engine. */
  executePendingJobs(maxJobsToExecute: number): { readonly error?: QuickJSHandle };
  hasPendingJob(): boolean;
}

/** The engine parts a script runs with, all owned and disposed by the session. */
export interface GuestScriptParts {
  /** The runtime's job queue. */
  readonly jobs: GuestJobs;
  readonly vm: QuickJSContext;
  readonly calls: GuestCalls;
  readonly prelude: GuestPrelude;
  readonly channel: GuestChannel;
  /** Whether the server has stopped the run. */
  readonly shouldStop: () => boolean;
  readonly limits: WorkerLimits;
}

/** A script that threw, as the worker reports it. */
type Threw = Extract<GuestOutcome, { status: "threw" }>;

const STOPPED: GuestOutcome = { status: "stopped" };
const UNSETTLED: GuestOutcome = { status: "unsettled" };
/** The description used when the engine could not describe what the script threw. */
const UNREADABLE_ERROR = "Error: the error could not be read";
/**
 * The most jobs run before the driver checks the stop again. An interrupted job becomes a promise
 * rejection the script can catch and answer with more jobs, so the queue may never empty on its
 * own; checking between batches stops such a script without waiting for the thread to be ended.
 */
const MAX_JOBS_PER_TURN = 1_000;

/** One script in a set-up engine. */
export class GuestScript {
  private promise: QuickJSHandle | undefined;

  /**
   * @param parts - The engine parts; the script disposes only what it makes itself.
   */
  constructor(private readonly parts: GuestScriptParts) {}

  /**
   * Starts the script as the body of an async function and drives it to its end.
   *
   * @param script - The script.
   * @returns How it ended.
   */
  async run(script: string): Promise<GuestOutcome> {
    const started = this.parts.prelude.start(script);
    if ("error" in started) {
      return this.compileFailure(started.error);
    }
    this.promise = started.value;
    return this.drive(started.value);
  }

  /** Disposes the script's promise. */
  dispose(): void {
    this.promise?.dispose();
  }

  /** Runs jobs and settles calls until the promise settles, the run stops, or nothing can go on. */
  private async drive(promise: QuickJSHandle): Promise<GuestOutcome> {
    for (;;) {
      if (this.parts.shouldStop()) {
        return STOPPED;
      }
      const jobs = this.parts.jobs.executePendingJobs(MAX_JOBS_PER_TURN);
      if (jobs.error !== undefined) {
        return this.rejection(jobs.error);
      }
      const settled = this.readSettled(promise);
      if (settled !== undefined) {
        return settled;
      }
      if (this.parts.jobs.hasPendingJob()) {
        continue;
      }
      if (this.parts.calls.pendingCount === 0) {
        // Nothing can settle the promise: no timers exist, no job is queued, no call is in flight.
        return UNSETTLED;
      }
      await this.settleNextAnswer();
    }
  }

  /** Waits for the server's next message: an answer to apply, or `stop`. */
  private async settleNextAnswer(): Promise<void> {
    const message = await this.parts.channel.next();
    if (message.kind === "answer") {
      this.parts.calls.settle(message, this.parts.prelude);
    }
  }

  /** The outcome once the script's promise has settled, or `undefined` while it is pending. */
  private readSettled(promise: QuickJSHandle): GuestOutcome | undefined {
    const state = this.parts.vm.getPromiseState(promise);
    if (state.type === "pending") {
      return undefined;
    }
    return state.type === "fulfilled" ? this.returned(state.value) : this.rejection(state.error);
  }

  /** The script returned: copies its value out as JSON, bounded. */
  private returned(value: QuickJSHandle): GuestOutcome {
    try {
      if (this.parts.vm.typeof(value) === "undefined") {
        return { status: "returned" };
      }
      return this.readEncoded(this.parts.prelude.encode(value));
    } finally {
      value.dispose();
    }
  }

  /** Reads the JSON text of the script's value. */
  private readEncoded(encoded: HelperResult): GuestOutcome {
    if ("error" in encoded) {
      // Writing JSON only throws when the engine stops or runs out of memory.
      return this.rejection(encoded.error);
    }
    const { vm, limits } = this.parts;
    const read = readGuestString(vm, encoded.value, limits.resultLength);
    encoded.value.dispose();
    if ("problem" in read) {
      return { status: "unreadable_result", problem: read.problem };
    }
    return { status: "returned", result: read.text };
  }

  /** The script threw, or its promise rejected: describes the error and disposes it. */
  private rejection(error: QuickJSHandle): Threw {
    try {
      const description = this.parts.prelude.describe(error) ?? UNREADABLE_ERROR;
      const limit = limitInDescription(description);
      return { status: "threw", error: description, ...(limit === undefined ? {} : { limit }) };
    } finally {
      error.dispose();
    }
  }

  /** Compiling failed: a syntax error, unless an engine limit stopped the parser. */
  private compileFailure(error: QuickJSHandle): GuestOutcome {
    const outcome = this.rejection(error);
    return outcome.limit === undefined ? { status: "syntax_error", error: outcome.error } : outcome;
  }
}
