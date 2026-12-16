/** Thrown by {@link ConcurrencyLimiter.run} when the caller aborts while still waiting for a slot. */
export class QueueWaitAbortedError extends Error {
  constructor() {
    super("Aborted while waiting for a free CLI slot");
    this.name = "QueueWaitAbortedError";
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
   * @returns Frees the slot; a second call does nothing.
   * @throws QueueWaitAbortedError when aborted before a slot was free.
   */
  async hold(key: string, signal?: AbortSignal): Promise<() => void> {
    await this.acquire(key, signal);
    let isReleased = false;
    return () => {
      if (!isReleased) {
        isReleased = true;
        this.release(key);
      }
    };
  }

  /** Takes a slot now, or waits in line for one. */
  private acquire(key: string, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new QueueWaitAbortedError());
    }
    const queue = this.queueFor(key);
    if (queue.active < this.limit) {
      queue.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        queue.waiting.splice(queue.waiting.indexOf(waiter), 1);
        reject(new QueueWaitAbortedError());
      };
      const waiter: Waiter = {
        grant: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      queue.waiting.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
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
