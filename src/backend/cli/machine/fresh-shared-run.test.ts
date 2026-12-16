import { describe, expect, it } from "vitest";
import { FreshSharedRun } from "./fresh-shared-run.js";

/** One run the test settles by hand. */
interface HeldRun {
  readonly resolve: (value: string) => void;
  readonly reject: (error: Error) => void;
}

/** A task whose runs the test counts and settles one by one. */
class HeldTask {
  readonly runs: HeldRun[] = [];

  /** The task to hand to `FreshSharedRun`. */
  readonly task = (): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      this.runs.push({ resolve, reject });
    });

  /** Settles run `index` with a value. */
  finish(index: number, value: string): void {
    this.runs[index]?.resolve(value);
  }

  /** Settles run `index` with a failure. */
  fail(index: number, error: Error): void {
    this.runs[index]?.reject(error);
  }
}

/** The error a caller gets when it stops waiting. */
class StoppedWaiting extends Error {}

/** A shared run over a held task. */
function sharedRun(held: HeldTask): FreshSharedRun<string> {
  return new FreshSharedRun(held.task, () => new StoppedWaiting("stopped waiting"));
}

/**
 * Lets the event loop take two turns: in the first, a run that just ended schedules the next; in
 * the second, that run starts.
 */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
}

/** A caller's failure, caught at once so it is never reported as unhandled. */
function failureOf(caller: Promise<string>): Promise<unknown> {
  return caller.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("FreshSharedRun", () => {
  it("starts one run for callers that ask in the same turn, and gives each its value", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);

    const callers = [shared.join(), shared.join(), shared.join(), shared.join(), shared.join()];
    await nextTurn();
    held.finish(0, "listing");

    expect(held.runs).toHaveLength(1);
    await expect(Promise.all(callers)).resolves.toEqual(Array(5).fill("listing"));
  });

  it("never joins a running run: callers that ask while it runs share exactly one more", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const first = shared.join();
    await nextTurn();

    const later = [shared.join(), shared.join(), shared.join()];
    await nextTurn();
    const runsWhileFirstRuns = held.runs.length;
    held.finish(0, "first");
    await nextTurn();
    held.finish(1, "second");

    expect(runsWhileFirstRuns).toBe(1);
    await expect(first).resolves.toBe("first");
    await expect(Promise.all(later)).resolves.toEqual(["second", "second", "second"]);
    expect(held.runs).toHaveLength(2);
  });

  it("gives a caller that asks after a change a run that started after it", async () => {
    const saved = new Set(["harness", "build-server"]);
    const answers: Array<(value: string) => void> = [];
    const shared = new FreshSharedRun<string>(
      () => {
        // The run reads the store when it starts, as `environment list` does.
        const snapshot = [...saved].join(",");
        return new Promise((resolve) => answers.push(() => resolve(snapshot)));
      },
      () => new StoppedWaiting(),
    );
    const before = shared.join();
    await nextTurn();

    saved.delete("build-server");
    saved.add("ci");
    const after = shared.join();
    answers[0]?.("");
    await nextTurn();
    answers[1]?.("");

    await expect(before).resolves.toBe("harness,build-server");
    await expect(after).resolves.toBe("harness,ci");
  });

  it("reuses no finished run: two callers one after another start two runs", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);

    const first = shared.join();
    await nextTurn();
    held.finish(0, "first");
    await first;
    const second = shared.join();
    await nextTurn();
    held.finish(1, "second");

    await expect(second).resolves.toBe("second");
    expect(held.runs).toHaveLength(2);
  });

  it("fails only the callers that shared a failed run, and the next run starts fresh", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const failure = new Error("the listing timed out");
    const sharers = [failureOf(shared.join()), failureOf(shared.join())];
    await nextTurn();
    const later = shared.join();

    held.fail(0, failure);
    await nextTurn();
    held.finish(1, "fresh");

    await expect(Promise.all(sharers)).resolves.toEqual([failure, failure]);
    await expect(later).resolves.toBe("fresh");
  });

  it("fails the sharers of a task that throws before it returns, and the next run starts", async () => {
    const failure = new Error("the CLI could not start");
    let starts = 0;
    const shared = new FreshSharedRun<string>(
      () => {
        starts += 1;
        if (starts === 1) {
          throw failure;
        }
        return Promise.resolve("second");
      },
      () => new StoppedWaiting(),
    );

    await expect(shared.join()).rejects.toBe(failure);
    await expect(shared.join()).resolves.toBe("second");
    expect(starts).toBe(2);
  });
});

describe("FreshSharedRun when callers stop waiting", () => {
  it("rejects a caller that stops waiting, and leaves the run to the others", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const leaving = new AbortController();
    const leaver = failureOf(shared.join(leaving.signal));
    const stayer = shared.join(new AbortController().signal);
    await nextTurn();

    leaving.abort();
    held.finish(0, "listing");

    expect(await leaver).toBeInstanceOf(StoppedWaiting);
    await expect(stayer).resolves.toBe("listing");
    expect(held.runs).toHaveLength(1);
  });

  it("refuses a caller whose signal is already aborted, and starts nothing", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);

    const caller = failureOf(shared.join(AbortSignal.abort()));
    await nextTurn();

    expect(await caller).toBeInstanceOf(StoppedWaiting);
    expect(held.runs).toHaveLength(0);
  });

  it("never starts a waiting run whose callers have all left", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const first = shared.join();
    await nextTurn();
    const leaving = new AbortController();
    const leaver = failureOf(shared.join(leaving.signal));

    leaving.abort();
    held.finish(0, "first");
    await first;
    await nextTurn();
    const runsAfterFirst = held.runs.length;
    const next = shared.join();
    await nextTurn();
    held.finish(1, "next");

    expect(await leaver).toBeInstanceOf(StoppedWaiting);
    expect(runsAfterFirst).toBe(1);
    await expect(next).resolves.toBe("next");
  });

  it("never starts a run its callers left before it started", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const leaving = new AbortController();

    const leaver = failureOf(shared.join(leaving.signal));
    leaving.abort();
    await nextTurn();

    expect(await leaver).toBeInstanceOf(StoppedWaiting);
    expect(held.runs).toHaveLength(0);
  });

  it("lets a running run whose callers all left go on to its end before the next starts", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const leaving = new AbortController();
    const leaver = failureOf(shared.join(leaving.signal));
    await nextTurn();

    leaving.abort();
    const next = shared.join();
    await nextTurn();
    const runsBeforeTheFirstEnds = held.runs.length;
    held.fail(0, new Error("nobody reads this"));
    await nextTurn();
    held.finish(1, "next");

    expect(await leaver).toBeInstanceOf(StoppedWaiting);
    expect(runsBeforeTheFirstEnds).toBe(1);
    await expect(next).resolves.toBe("next");
  });

  it("keeps a caller's value when its signal aborts after the run ended", async () => {
    const held = new HeldTask();
    const shared = sharedRun(held);
    const late = new AbortController();
    const caller = shared.join(late.signal);
    await nextTurn();

    held.finish(0, "listing");
    const value = await caller;
    late.abort();

    expect(value).toBe("listing");
  });
});
