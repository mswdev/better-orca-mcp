import { describe, expect, it } from "vitest";
import {
  ConcurrencyLimiter,
  longWaitProcessSlotsFor,
  MIN_PROCESS_SLOTS,
  type ProcessKind,
  ProcessSlots,
  QueueWaitAbortedError,
  QueueWaitTimedOutError,
} from "./concurrency-limiter.js";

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

  it("gives up a queued place once its time has passed, and the next in line gets the slot", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const release = await limiter.hold("alpha");

    const timedOut = limiter.hold("alpha", undefined, SHORT_WAIT_MS);
    const next = limiter.hold("alpha");
    await expect(timedOut).rejects.toBeInstanceOf(QueueWaitTimedOutError);
    release();

    expect(typeof (await next)).toBe("function");
  });
});

/** A wait short enough for a test, long enough to be sure it was waiting. */
const SHORT_WAIT_MS = 50;

/** Holds a slot of each kind given, in order, and returns their releases. */
async function holding(slots: ProcessSlots, kinds: readonly ProcessKind[]) {
  const releases: (() => void)[] = [];
  for (const kind of kinds) {
    releases.push(await slots.hold({ kind }));
  }
  return releases;
}

/** Takes one call slot for each target named, in order; returns their releases. */
async function holdingFor(slots: ProcessSlots, keys: readonly string[]) {
  const releases: (() => void)[] = [];
  for (const key of keys) {
    releases.push(await slots.hold({ kind: "call", key }));
  }
  return releases;
}

/** Records the order in which waiters are granted. */
function granted(order: string[], name: string, waiting: Promise<() => void>) {
  return waiting.then((release) => {
    order.push(name);
    return release;
  });
}

describe("ProcessSlots", () => {
  it(`refuses fewer than ${MIN_PROCESS_SLOTS} slots, or a fraction`, () => {
    expect(() => new ProcessSlots(MIN_PROCESS_SLOTS - 1)).toThrow(/at least 3/);
    expect(() => new ProcessSlots(3.5)).toThrow(/integer/);
    expect(() => new ProcessSlots(3).resize(2)).toThrow(/at least 3/);
  });

  it("lets long waits hold every slot but the machine command's and the ordinary calls' own", () => {
    const limits = [3, 4, 5, 8, 16].map(longWaitProcessSlotsFor);

    expect(limits).toEqual([1, 2, 3, 6, 14]);
  });

  it("keeps the last slot for a machine command, which takes it while calls hold the rest", async () => {
    const slots = new ProcessSlots(4);
    await holding(slots, ["call", "call", "call"]);
    let isCallGranted = false;

    void slots.hold({ kind: "call" }).then(() => {
      isCallGranted = true;
    });
    const machine = await slots.hold({ kind: "machine" });
    await settle();

    expect(slots.inUse).toEqual({ machine: 1, call: 3, "long-wait": 0 });
    expect(isCallGranted).toBe(false);
    machine();
  });

  it("lets a machine command take any free slot, so it never waits behind calls", async () => {
    const slots = new ProcessSlots(4);
    await holding(slots, ["call", "machine"]);

    await slots.hold({ kind: "machine" });

    expect(slots.inUse).toEqual({ machine: 2, call: 1, "long-wait": 0 });
  });

  it("holds long waits to their limit without holding up the calls queued behind them", async () => {
    const slots = new ProcessSlots(5);
    await holding(slots, ["long-wait", "long-wait", "long-wait"]);
    let isWaitGranted = false;

    void slots.hold({ kind: "long-wait" }).then(() => {
      isWaitGranted = true;
    });
    await holding(slots, ["call"]);
    await settle();

    expect(isWaitGranted).toBe(false);
    expect(slots.inUse).toEqual({ machine: 0, call: 1, "long-wait": 3 });
  });

  it("grants the earliest waiter that may take a free slot, across kinds", async () => {
    const slots = new ProcessSlots(3);
    const [firstWait, firstCall] = await holding(slots, ["long-wait", "call"]);
    const order: string[] = [];

    const waits = [
      granted(order, "second wait", slots.hold({ kind: "long-wait" })),
      granted(order, "second call", slots.hold({ kind: "call" })),
      granted(order, "third call", slots.hold({ kind: "call" })),
    ];
    firstCall?.();
    await settle();
    const afterCall = [...order];
    firstWait?.();
    await settle();

    expect(afterCall).toEqual(["second call"]);
    expect(order).toEqual(["second call", "second wait"]);
    expect(waits).toHaveLength(3);
  });

  it("gives back a waiting place on abort or timeout without taking a slot", async () => {
    const slots = new ProcessSlots(3);
    const [first] = await holding(slots, ["call", "call"]);
    const controller = new AbortController();

    const aborted = slots.hold({ kind: "call" }, controller.signal);
    const timedOut = slots.hold({ kind: "call" }, undefined, SHORT_WAIT_MS);
    controller.abort();
    await expect(aborted).rejects.toBeInstanceOf(QueueWaitAbortedError);
    await expect(timedOut).rejects.toBeInstanceOf(QueueWaitTimedOutError);
    first?.();

    expect(slots.inUse).toEqual({ machine: 0, call: 1, "long-wait": 0 });
    await expect(slots.hold({ kind: "call" }, AbortSignal.abort())).rejects.toBeInstanceOf(
      QueueWaitAbortedError,
    );
  });

  it("grants a free slot to a target holding none before earlier calls of a target holding more", async () => {
    const slots = new ProcessSlots(4);
    const [busy] = await holdingFor(slots, ["busy", "busy", "other"]);
    const order: string[] = [];

    const waits = [
      granted(order, "busy's third", slots.hold({ kind: "call", key: "busy" })),
      granted(order, "idle's first", slots.hold({ kind: "call", key: "idle" })),
    ];
    busy?.();
    await settle();

    expect(order).toEqual(["idle's first"]);
    expect(waits).toHaveLength(2);
  });

  it("grants targets holding as many in the order their calls arrived", async () => {
    const slots = new ProcessSlots(4);
    const [first] = await holdingFor(slots, ["busy", "busy", "busy"]);
    const order: string[] = [];

    const waits = [
      granted(order, "second", slots.hold({ kind: "call", key: "second" })),
      granted(order, "third", slots.hold({ kind: "call", key: "third" })),
    ];
    first?.();
    await settle();

    expect(order).toEqual(["second"]);
    expect(waits).toHaveLength(2);
  });

  it("serves a target with many calls waiting after the others while it holds more, then in turn", async () => {
    const slots = new ProcessSlots(5);
    const [many, one, two] = await holdingFor(slots, ["many", "one", "two", "many"]);
    const order: string[] = [];

    const waits = [
      granted(order, "many 1", slots.hold({ kind: "call", key: "many" })),
      granted(order, "many 2", slots.hold({ kind: "call", key: "many" })),
      granted(order, "one", slots.hold({ kind: "call", key: "one" })),
      granted(order, "two", slots.hold({ kind: "call", key: "two" })),
    ];
    for (const release of [one, two, many]) {
      release?.();
      await settle();
    }

    // The third slot frees when every target holds one: the earliest waiter, many's, goes first.
    expect(order).toEqual(["one", "two", "many 1"]);
    expect(waits).toHaveLength(4);
  });

  it("passes over a wait the wait limit forbids, whatever its target holds", async () => {
    const slots = new ProcessSlots(5);
    await holding(slots, ["long-wait", "long-wait", "long-wait"]);
    const [call] = await holdingFor(slots, ["caller"]);
    const order: string[] = [];

    const waits = [
      granted(order, "idle's wait", slots.hold({ kind: "long-wait", key: "idle" })),
      granted(order, "caller's call", slots.hold({ kind: "call", key: "caller" })),
    ];
    call?.();
    await settle();

    expect(order).toEqual(["caller's call"]);
    expect(slots.inUse).toEqual({ machine: 0, call: 1, "long-wait": 3 });
    expect(waits).toHaveLength(2);
  });

  it("frees a slot once however often its release is called", async () => {
    const slots = new ProcessSlots(3);
    const [release] = await holding(slots, ["call"]);

    release?.();
    release?.();

    expect(slots.inUse).toEqual({ machine: 0, call: 0, "long-wait": 0 });
  });

  it("grants the waiters a larger size makes room for, and nothing more while a smaller one is full", async () => {
    const slots = new ProcessSlots(3);
    const [first, second] = await holding(slots, ["call", "call"]);
    const order: string[] = [];

    const waiting = granted(order, "third call", slots.hold({ kind: "call" }));
    slots.resize(4);
    await waiting;
    slots.resize(3);
    first?.();
    const fourth = granted(order, "fourth call", slots.hold({ kind: "call" }));
    await settle();
    const whileOver = [...order];
    second?.();
    await fourth;

    expect(whileOver).toEqual(["third call"]);
    expect(order).toEqual(["third call", "fourth call"]);
  });
});
