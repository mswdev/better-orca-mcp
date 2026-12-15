import { ConcurrencyLimiter } from "./concurrency-limiter.js";

/**
 * The most bytes an answer may grow to before it needs one of the server's large-answer slots.
 * Most answers stay far below it: the default output limit is 64 KiB, and a listing of 200
 * worktrees is about 200 KiB.
 */
export const FREE_ANSWER_BYTES = 1024 * 1024;

/**
 * Answers past {@link FREE_ANSWER_BYTES} read at once across the whole server, by both backends:
 * a CLI run whose output grows past it, and every staged native answer. Others wait their turn.
 */
export const LARGE_ANSWER_SLOTS = 2;

/** The one key of the server-wide queue. */
const SERVER_KEY = "server";

/**
 * The server's slots for large answers. One instance is shared by both backends, so at most
 * {@link LARGE_ANSWER_SLOTS} large answers are read, parsed and redacted at once, whichever backend
 * reads them and whichever target sends them.
 */
export class AnswerSlots {
  private readonly limiter: ConcurrencyLimiter;

  /**
   * @param count - Slots; {@link LARGE_ANSWER_SLOTS} outside tests.
   */
  constructor(count: number = LARGE_ANSWER_SLOTS) {
    this.limiter = new ConcurrencyLimiter(count);
  }

  /**
   * Runs a read once a slot is free, and frees the slot when it settles.
   *
   * @param read - The read.
   * @param signal - Gives up waiting when it aborts.
   * @returns The read's result.
   * @throws QueueWaitAbortedError when the signal aborts before the read starts.
   */
  run<Value>(read: () => Promise<Value>, signal?: AbortSignal): Promise<Value> {
    return this.limiter.run(SERVER_KEY, read, signal);
  }

  /**
   * Takes a slot once one is free and keeps it until the returned function is called.
   *
   * @param signal - Gives up waiting when it aborts.
   * @returns Frees the slot; calling it again does nothing.
   * @throws QueueWaitAbortedError when the signal aborts before a slot is free.
   */
  hold(signal?: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      // The slot is held while this promise is pending; its resolver is the release handed out.
      const held = () => new Promise<void>((release) => resolve(() => release()));
      this.limiter.run(SERVER_KEY, held, signal).catch(reject);
    });
  }
}

/**
 * One answer's claim on a slot: taken when the answer grows past {@link FREE_ANSWER_BYTES}, kept
 * until the answer is read, and given up by {@link AnswerTicket.finish} whatever happened, even
 * while still waiting.
 */
export class AnswerTicket {
  private readonly finished = new AbortController();
  private release: (() => void) | undefined;

  /**
   * @param slots - The server's slots.
   */
  constructor(private readonly slots: AnswerSlots) {}

  /**
   * Waits for a slot and keeps it. Resolves at once, without a slot, when the ticket has finished.
   *
   * @returns Resolves once the slot is held, or the ticket finished.
   */
  async admit(): Promise<void> {
    let release: () => void;
    try {
      release = await this.slots.hold(this.finished.signal);
    } catch {
      // Only a finished ticket aborts the wait: the answer no longer needs a slot.
      return;
    }
    if (this.finished.signal.aborted) {
      release();
      return;
    }
    this.release = release;
  }

  /** Gives up the slot, or the place in the queue for one. */
  finish(): void {
    this.finished.abort();
    this.release?.();
    this.release = undefined;
  }
}
