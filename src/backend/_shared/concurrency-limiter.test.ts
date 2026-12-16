import { describe, expect, it } from "vitest";
import { ConcurrencyLimiter, QueueWaitAbortedError } from "./concurrency-limiter.js";

/** A task that runs until released, recording when it started. */
function heldTask(
  started: string[],
  name: string,
): { task: () => Promise<string>; release: () => void } {
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    task: async () => {
      started.push(name);
      await done;
      return name;
    },
    release: () => release(),
  };
}

/** Lets queued promise callbacks run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe("ConcurrencyLimiter", () => {
  it("refuses a limit below one", () => {
    expect(() => new ConcurrencyLimiter(0)).toThrow(/positive integer/);
    expect(() => new ConcurrencyLimiter(1.5)).toThrow(/positive integer/);
  });

  it("runs at most the limit per key, first come first served", async () => {
    const limiter = new ConcurrencyLimiter(2);
    const started: string[] = [];
    const tasks = ["a", "b", "c", "d"].map((name) => heldTask(started, name));

    const results = tasks.map(({ task }) => limiter.run("harness", task));
    await settle();
    const startedFirst = [...started];
    tasks[0]?.release();
    await settle();
    const startedSecond = [...started];
    for (const { release } of tasks) {
      release();
    }

    expect(startedFirst).toEqual(["a", "b"]);
    expect(startedSecond).toEqual(["a", "b", "c"]);
    expect(await Promise.all(results)).toEqual(["a", "b", "c", "d"]);
  });

  it("never makes one key wait for another", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const started: string[] = [];
    const slow = heldTask(started, "slow");
    const other = heldTask(started, "other");

    const slowResult = limiter.run("slow-target", slow.task);
    const otherResult = limiter.run("other-target", other.task);
    await settle();
    other.release();
    slow.release();

    expect(started).toEqual(["slow", "other"]);
    expect(await Promise.all([slowResult, otherResult])).toEqual(["slow", "other"]);
  });

  it("frees the slot when a task fails", async () => {
    const limiter = new ConcurrencyLimiter(1);

    const failed = limiter.run("harness", async () => {
      throw new Error("boom");
    });
    const next = limiter.run("harness", async () => "next");

    await expect(failed).rejects.toThrow("boom");
    expect(await next).toBe("next");
  });

  it("gives up a queued place when the caller aborts", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const started: string[] = [];
    const first = heldTask(started, "first");
    const controller = new AbortController();

    const firstResult = limiter.run("harness", first.task);
    const aborted = limiter.run("harness", async () => "never", controller.signal);
    const third = limiter.run("harness", async () => "third");
    controller.abort();
    first.release();

    await expect(aborted).rejects.toBeInstanceOf(QueueWaitAbortedError);
    expect(await firstResult).toBe("first");
    expect(await third).toBe("third");
  });

  it("refuses an already aborted call without queueing it", async () => {
    const limiter = new ConcurrencyLimiter(1);

    const result = limiter.run("harness", async () => "never", AbortSignal.abort());

    await expect(result).rejects.toBeInstanceOf(QueueWaitAbortedError);
    expect(await limiter.run("harness", async () => "free")).toBe("free");
  });

  it("stops listening for abort once a queued task starts", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const started: string[] = [];
    const first = heldTask(started, "first");
    const controller = new AbortController();

    const firstResult = limiter.run("harness", first.task);
    const second = limiter.run("harness", async () => "second", controller.signal);
    first.release();
    await firstResult;
    const secondResult = await second;
    controller.abort();

    expect(secondResult).toBe("second");
  });
  it("holds a slot past the task that took it, and frees it once however often its release is called", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const release = await limiter.hold("alpha");
    let isSecondStarted = false;
    const second = limiter.hold("alpha").then((releaseSecond) => {
      isSecondStarted = true;
      return releaseSecond;
    });

    await Promise.resolve();
    const isStartedWhileHeld = isSecondStarted;
    release();
    release();
    const releaseSecond = await second;
    let isThirdStarted = false;
    void limiter.hold("alpha").then(() => {
      isThirdStarted = true;
    });
    await Promise.resolve();

    expect(isStartedWhileHeld).toBe(false);
    expect(isSecondStarted).toBe(true);
    expect(isThirdStarted).toBe(false);
    releaseSecond();
  });
});
