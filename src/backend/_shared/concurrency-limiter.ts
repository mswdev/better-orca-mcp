import { LISTING_PROCESS_RESERVE } from "../../config/cli-processes.js";
/** Thrown by {@link ConcurrencyLimiter.run} when the caller aborts while still waiting for a slot. */
export class QueueWaitAbortedError extends Error {
  constructor() {
    super("Aborted while waiting for a free CLI slot");
    this.name = "QueueWaitAbortedError";
  }
}

/** Thrown when a wait for a slot outlasts the time it was given: nothing ran. */
export class QueueWaitTimedOutError extends Error {
  constructor() {
    super("No slot was free within the time given");
    this.name = "QueueWaitTimedOutError";
  }
}

/** One caller waiting for a slot. */
interface Waiter {
  readonly grant: () => void;
}

/** Slots in use and callers waiting, for one key. */
interface KeyQueue {
  active: number;
  readonly waiting: Waiter[];
}

/**
 * Runs at most `limit` tasks at once per key (per target), first come first served. Tasks for
 * different keys never wait for each other, so one slow target cannot hold up the others.
 */
export class ConcurrencyLimiter {
  private readonly queues = new Map<string, KeyQueue>();

  /**
   * @param limit - Tasks allowed at once per key; at least 1.
   * @throws Error when `limit` is not a positive integer.
   */
  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error("The concurrency limit must be a positive integer");
    }
  }

  /**
   * Runs a task once a slot for its key is free.
   *
   * @param key - The queue to wait in, such as a target name.
   * @param task - The work; its slot is released when it settles.
   * @param signal - Aborting it while the task still waits gives up the place in the queue.
   * @returns The task's result.
   * @throws QueueWaitAbortedError when aborted before the task started; otherwise whatever the
   *   task throws.
   */
  async run<Value>(key: string, task: () => Promise<Value>, signal?: AbortSignal): Promise<Value> {
    const release = await this.hold(key, signal);
    try {
      return await task();
    } finally {
      release();
    }
  }

  /**
   * Takes a slot for a key, waiting in line for one, and hands back its release: for a slot kept
   * past the task that took it, such as a paired call's, kept until the call's answer has run
   * its steps.
   *
   * @param key - The queue to wait in, such as a target name.
   * @param signal - Aborting it while still waiting gives up the place in the queue.
   * @param timeoutMs - Gives up the place in the queue after this long; no limit when unset.
   * @returns Frees the slot; a second call does nothing.
   * @throws QueueWaitAbortedError when aborted before a slot was free, and
   *   QueueWaitTimedOutError when `timeoutMs` passed first.
   */
  async hold(key: string, signal?: AbortSignal, timeoutMs?: number): Promise<() => void> {
    await this.acquire(key, { signal, timeoutMs });
    return releaseOnce(() => this.release(key));
  }

  /** Takes a slot now, or waits in line for one. */
  private acquire(key: string, wait: SlotWait): Promise<void> {
    if (wait.signal?.aborted) {
      return Promise.reject(new QueueWaitAbortedError());
    }
    const queue = this.queueFor(key);
    if (queue.active < this.limit) {
      queue.active += 1;
      return Promise.resolve();
    }
    return waitInLine(queue.waiting, (grant) => ({ grant }), wait);
  }

  /** Hands the slot to the next waiter, or frees it. */
  private release(key: string): void {
    const queue = this.queueFor(key);
    const next = queue.waiting.shift();
    if (next !== undefined) {
      next.grant();
      return;
    }
    queue.active -= 1;
    if (queue.active === 0) {
      this.queues.delete(key);
    }
  }

  /** The queue for a key, created on first use. */
  private queueFor(key: string): KeyQueue {
    let queue = this.queues.get(key);
    if (queue === undefined) {
      queue = { active: 0, waiting: [] };
      this.queues.set(key, queue);
    }
    return queue;
  }
}

/**
 * What a process is for, which decides which of the server's process slots it may take:
 * - `machine`: a machine-scoped command; in the server only the listing of the targets. It may take
 *   any free slot, so it never waits behind calls.
 * - `call`: an ordinary call. It may take any slot but the one kept for machine commands.
 * - `long-wait`: a call that waits on purpose. It may take what a call may, and only while fewer
 *   than {@link longWaitProcessSlotsFor} long waits hold slots.
 */
export type ProcessKind = "machine" | "call" | "long-wait";

/**
 * Slots only machine commands may take, so a call's target is never resolved behind a queue: the
 * listing's reserve, as fan-outs count it too.
 */
export const MACHINE_PROCESS_RESERVE = LISTING_PROCESS_RESERVE;

/**
 * Slots no long wait may hold, besides the machine command's: an ordinary call always finds one,
 * however many waits are held. Provisional: to be set from measured rows (one, or two if ordinary
 * calls starve with one).
 */
export const ORDINARY_PROCESS_RESERVE = 1;

/**
 * The fewest process slots that leave every kind one it can take: the machine command's, the
 * ordinary calls' own, and one a long wait may hold.
 */
export const MIN_PROCESS_SLOTS = MACHINE_PROCESS_RESERVE + ORDINARY_PROCESS_RESERVE + 1;

/**
 * How many of the server's process slots long waits may hold at once: every slot but the machine
 * command's and the ordinary calls' own ({@link ORDINARY_PROCESS_RESERVE}), so a listing and an
 * ordinary call always find one, however many waits are held. Each target's own rule (all of its
 * slots but one) applies before this one.
 *
 * @param capacity - The server's process slots, at least {@link MIN_PROCESS_SLOTS}.
 * @returns The slots long waits may hold, at least 1.
 */
export function longWaitProcessSlotsFor(capacity: number): number {
  return Math.max(1, capacity - MACHINE_PROCESS_RESERVE - ORDINARY_PROCESS_RESERVE);
}

/** One caller waiting for a process slot of a kind. */
interface KindWaiter extends Waiter {
  readonly kind: ProcessKind;
}

/**
 * The server's slots for processes: one pool every key shares, so at most `capacity` processes run
 * at once whatever the number of targets. Callers wait in one line, first come first served
 * across keys: a free slot goes to the earliest waiter whose kind may take it. Callers take their
 * target's own slot before they wait here, so one target has at most its own limit in this line.
 */
export class ProcessSlots {
  private capacity = MIN_PROCESS_SLOTS;
  private readonly held: Record<ProcessKind, number> = { machine: 0, call: 0, "long-wait": 0 };
  private readonly waiting: KindWaiter[] = [];

  /**
   * @param capacity - Processes allowed at once; at least {@link MIN_PROCESS_SLOTS}.
   * @throws Error when `capacity` is not an integer of at least {@link MIN_PROCESS_SLOTS}.
   */
  constructor(capacity: number) {
    this.resize(capacity);
  }

  /**
   * Sets how many processes may run at once. Slots already held stay held; a smaller pool grants
   * nothing until enough are given back.
   *
   * @param capacity - Processes allowed at once; at least {@link MIN_PROCESS_SLOTS}.
   * @throws Error when `capacity` is not an integer of at least {@link MIN_PROCESS_SLOTS}.
   */
  resize(capacity: number): void {
    if (!Number.isInteger(capacity) || capacity < MIN_PROCESS_SLOTS) {
      throw new Error(`The process slots must be an integer of at least ${MIN_PROCESS_SLOTS}`);
    }
    this.capacity = capacity;
    this.grantWaiting();
  }

  /**
   * Takes a slot for a process of a kind, waiting in line for one.
   *
   * @param kind - What the process is for.
   * @param signal - Aborting it while still waiting gives up the place in line.
   * @param timeoutMs - Gives up the place in line after this long; no limit when unset.
   * @returns Frees the slot; a second call does nothing.
   * @throws QueueWaitAbortedError when aborted before a slot was free, and
   *   QueueWaitTimedOutError when `timeoutMs` passed first.
   */
  async hold(kind: ProcessKind, signal?: AbortSignal, timeoutMs?: number): Promise<() => void> {
    if (signal?.aborted) {
      throw new QueueWaitAbortedError();
    }
    if (this.mayTake(kind)) {
      this.held[kind] += 1;
    } else {
      await waitInLine(this.waiting, (grant) => ({ kind, grant }), { signal, timeoutMs });
    }
    return releaseOnce(() => this.release(kind));
  }

  /** How many processes may run at once. */
  get size(): number {
    return this.capacity;
  }

  /** How many slots processes of each kind hold now. */
  get inUse(): Readonly<Record<ProcessKind, number>> {
    return { ...this.held };
  }

  /** Whether a process of the kind may take a slot now. */
  private mayTake(kind: ProcessKind): boolean {
    const outsideReserve = this.held.call + this.held["long-wait"];
    if (outsideReserve + this.held.machine >= this.capacity) {
      return false;
    }
    if (kind === "machine") {
      return true;
    }
    if (outsideReserve >= this.capacity - MACHINE_PROCESS_RESERVE) {
      return false;
    }
    return kind === "call" || this.held["long-wait"] < longWaitProcessSlotsFor(this.capacity);
  }

  /** Gives a slot back and hands free slots to the waiters that may take them. */
  private release(kind: ProcessKind): void {
    this.held[kind] -= 1;
    this.grantWaiting();
  }

  /** Grants every waiter that may take a slot now, earliest first. */
  private grantWaiting(): void {
    let index = 0;
    while (index < this.waiting.length) {
      const waiter = this.waiting[index] as KindWaiter;
      if (!this.mayTake(waiter.kind)) {
        index += 1;
        continue;
      }
      this.waiting.splice(index, 1);
      this.held[waiter.kind] += 1;
      waiter.grant();
    }
  }
}

/** What ends a wait for a slot besides a grant. */
interface SlotWait {
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
}

/**
 * Waits in a line until granted, aborted or out of time. The waiter leaves the line whichever comes
 * first, and its timer and listener are removed.
 */
function waitInLine<Entry extends Waiter>(
  line: Entry[],
  entryFor: (grant: () => void) => Entry,
  wait: SlotWait,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const leave = (error: Error) => {
      line.splice(line.indexOf(entry), 1);
      stopWatching();
      reject(error);
    };
    const onAbort = () => leave(new QueueWaitAbortedError());
    const timer =
      wait.timeoutMs === undefined
        ? undefined
        : setTimeout(() => leave(new QueueWaitTimedOutError()), wait.timeoutMs);
    const stopWatching = () => {
      clearTimeout(timer);
      wait.signal?.removeEventListener("abort", onAbort);
    };
    const entry = entryFor(() => {
      stopWatching();
      resolve();
    });
    line.push(entry);
    wait.signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Wraps a release so that calling it again does nothing. */
function releaseOnce(release: () => void): () => void {
  let isReleased = false;
  return () => {
    if (!isReleased) {
      isReleased = true;
      release();
    }
  };
}
