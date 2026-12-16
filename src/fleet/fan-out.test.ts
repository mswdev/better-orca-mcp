import { describe, expect, it } from "vitest";
import { FAN_OUT_STOP_MS, FAN_OUT_TIMEOUT_CODE, fanOut, fanOutBoundMs } from "./fan-out.js";
import { createLocalTarget, createPairedTarget, type Target } from "./target.js";

const LOCAL = createLocalTarget();
const FAST = createPairedTarget({ name: "fast", environmentName: "fast" });
const SLOW = createPairedTarget({ name: "slow", environmentName: "slow" });
const BROKEN = createPairedTarget({ name: "broken", environmentName: "broken" });

describe("fanOut", () => {
  it("returns one result per target, in order, with partial results and per-target errors", async () => {
    const task = async (target: Target) => {
      if (target.name === "broken") {
        throw new Error("fake-secret in a thrown message");
      }
      return `ok:${target.name}`;
    };

    const results = await fanOut([LOCAL, BROKEN, FAST], task, { timeoutMs: 1000 });

    expect(results).toEqual([
      { target: "local", ok: true, value: "ok:local" },
      {
        target: "broken",
        ok: false,
        error: { code: "internal", message: "The call to this target failed." },
      },
      { target: "fast", ok: true, value: "ok:fast" },
    ]);
  });

  it("gives up on a target at its timeout, aborts its signal, and waits at most the stop allowance for a task that ignores it", async () => {
    let abortedSignal: AbortSignal | undefined;
    const task = (target: Target, signal: AbortSignal) => {
      if (target.name === "slow") {
        abortedSignal = signal;
        return new Promise<string>(() => {});
      }
      return Promise.resolve("ok");
    };

    const startedAt = Date.now();
    const results = await fanOut([SLOW, FAST], task, { timeoutMs: 50 });

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(50 + FAN_OUT_STOP_MS - 10);
    expect(results[0]).toEqual({
      target: "slow",
      ok: false,
      error: { code: FAN_OUT_TIMEOUT_CODE, message: "The target did not answer within 50 ms." },
    });
    expect(results[1]).toEqual({ target: "fast", ok: true, value: "ok" });
    expect(abortedSignal?.aborted).toBe(true);
  }, 10_000);

  it("runs every target at once", async () => {
    const started: string[] = [];
    const task = async (target: Target) => {
      started.push(target.name);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return started.length;
    };

    const results = await fanOut([LOCAL, FAST, SLOW], task, { timeoutMs: 1000 });

    expect(results.map((result) => (result.ok ? result.value : 0))).toEqual([3, 3, 3]);
  });

  it("describes errors with the supplied describer", async () => {
    const task = async () => {
      throw new Error("x");
    };

    const results = await fanOut([FAST], task, {
      timeoutMs: 1000,
      describeError: () => ({ code: "target_unreachable", message: "Gone." }),
    });

    expect(results[0]).toEqual({
      target: "fast",
      ok: false,
      error: { code: "target_unreachable", message: "Gone." },
    });
  });

  it("catches a task that throws before returning a promise", async () => {
    const task = (): Promise<string> => {
      throw new Error("sync");
    };

    const results = await fanOut([FAST], task, { timeoutMs: 1000 });

    expect(results[0]?.ok).toBe(false);
  });

  it("returns nothing for no targets", async () => {
    expect(await fanOut([], async () => 1, { timeoutMs: 1000 })).toEqual([]);
  });
});

describe("fanOut with a concurrency", () => {
  /** Six targets: four that hang until their time is up, then two healthy ones. */
  const HANGING = ["h1", "h2", "h3", "h4"].map((name) =>
    createPairedTarget({ name, environmentName: name }),
  );
  const HEALTHY = ["ok1", "ok2"].map((name) => createPairedTarget({ name, environmentName: name }));
  const TIMEOUT_MS = 100;
  /** Room for timers and promise settling on a busy machine. */
  const SCHEDULING_SLACK_MS = 150;

  /** Hangs on the hanging targets until aborted; answers at once on the others. */
  function hangOrAnswer(target: Target, signal: AbortSignal): Promise<string> {
    if (!target.name.startsWith("h")) {
      return Promise.resolve(`ok:${target.name}`);
    }
    return new Promise((resolve) => signal.addEventListener("abort", () => resolve("late")));
  }

  it("never reports a healthy target as timed out because four others hung first", async () => {
    const options = { timeoutMs: TIMEOUT_MS, concurrency: 4 };
    const startedAt = Date.now();

    const results = await fanOut([...HANGING, ...HEALTHY], hangOrAnswer, options);

    const elapsedMs = Date.now() - startedAt;
    expect(results.map((result) => [result.target, result.ok])).toEqual([
      ["h1", false],
      ["h2", false],
      ["h3", false],
      ["h4", false],
      ["ok1", true],
      ["ok2", true],
    ]);
    expect(results.slice(0, 4).every((r) => !r.ok && r.error.code === FAN_OUT_TIMEOUT_CODE)).toBe(
      true,
    );
    expect(elapsedMs).toBeLessThan(fanOutBoundMs(6, options) + SCHEDULING_SLACK_MS);
  });

  it("works on at most the given number of targets at once", async () => {
    let running = 0;
    let mostRunning = 0;
    const task = async () => {
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running -= 1;
      return "ok";
    };

    const results = await fanOut([...HANGING, ...HEALTHY], task, {
      timeoutMs: 1000,
      concurrency: 4,
    });

    expect(mostRunning).toBe(4);
    expect(results.every((result) => result.ok)).toBe(true);
  });

  it("refuses a concurrency that is not a positive integer", async () => {
    await expect(fanOut([FAST], hangOrAnswer, { timeoutMs: 10, concurrency: 0 })).rejects.toThrow(
      /positive integer/,
    );
    expect(() => fanOutBoundMs(1, { timeoutMs: 10, concurrency: 1.5 })).toThrow(/positive integer/);
  });
});

describe("fanOutBoundMs", () => {
  it.each([
    [6, 4, 8_000],
    [4, 4, 4_000],
    [1, 4, 4_000],
    [9, 4, 12_000],
    [0, 4, 0],
  ])("bounds %i targets at concurrency %i by %i ms", (targetCount, concurrency, bound) => {
    expect(fanOutBoundMs(targetCount, { timeoutMs: 1_000, concurrency })).toBe(bound);
  });

  it("bounds a fan-out of every target at once by one timeout and one stop allowance", () => {
    expect(fanOutBoundMs(6, { timeoutMs: 1_000 })).toBe(1_000 + FAN_OUT_STOP_MS);
    expect(fanOutBoundMs(0, { timeoutMs: 1_000 })).toBe(0);
  });
});

/** What a stand-in call says when the server never started it. */
const NEVER_STARTED = "never started";
/** A call's own time and the fan-out's, the same, as for a health check. */
const SAME_TIMEOUT_MS = 100;

/**
 * A call that waits in line until its own deadline or its stop, whichever comes first, and then
 * says it never started; `ownDeadlineMs` sets its own clock apart from the fan-out's.
 */
function queuedCall(ownDeadlineMs: number) {
  return (_target: Target, signal: AbortSignal) =>
    new Promise<string>((resolve) => {
      const own = setTimeout(() => resolve(NEVER_STARTED), ownDeadlineMs);
      signal.addEventListener("abort", () => {
        clearTimeout(own);
        resolve(NEVER_STARTED);
      });
    });
}

/** Whether a result reports a target that was not asked: the call's own word, or the fan-out's. */
function isNotAsked(result: {
  ok: boolean;
  value?: unknown;
  error?: { serverNeverStarted?: true };
}) {
  return result.ok ? result.value === NEVER_STARTED : result.error?.serverNeverStarted === true;
}

describe("fanOut when the server never started a target's call", () => {
  const options = {
    timeoutMs: SAME_TIMEOUT_MS,
    isNeverStarted: (value: string) => value === NEVER_STARTED,
  };

  it.each([
    ["the call's own deadline first", SAME_TIMEOUT_MS - 20],
    ["the fan-out's timer first", SAME_TIMEOUT_MS + 20],
  ])("reports it as not asked, with %s", async (_label, ownDeadlineMs) => {
    const [result] = await fanOut([SLOW], queuedCall(ownDeadlineMs), options);

    expect(result && isNotAsked(result)).toBe(true);
  });

  it("reports it as not asked when both timers are due in one turn of a loop held busy", async () => {
    const running = fanOut([SLOW], queuedCall(SAME_TIMEOUT_MS), options);
    const busyUntil = Date.now() + SAME_TIMEOUT_MS * 3;
    while (Date.now() < busyUntil) {
      // Hold the loop past both deadlines, as a busy server can.
    }

    const [result] = await running;

    expect(result && isNotAsked(result)).toBe(true);
  });

  it("reports as soon as the stopped call says how it ended, without the stop allowance", async () => {
    const startedAt = Date.now();

    const [result] = await fanOut([SLOW], queuedCall(SAME_TIMEOUT_MS * 10), options);

    expect(result).toMatchObject({ ok: false, error: { serverNeverStarted: true } });
    expect(Date.now() - startedAt).toBeLessThan(SAME_TIMEOUT_MS + FAN_OUT_STOP_MS / 2);
  });

  it("reports a started call stopped at its time as out of time, not as not asked", async () => {
    const started = (_target: Target, signal: AbortSignal) =>
      new Promise<string>((resolve) => signal.addEventListener("abort", () => resolve("stopped")));

    const [result] = await fanOut([SLOW], started, options);

    expect(result).toEqual({
      target: "slow",
      ok: false,
      error: {
        code: FAN_OUT_TIMEOUT_CODE,
        message: `The target did not answer within ${SAME_TIMEOUT_MS} ms.`,
      },
    });
  });

  it("reads a thrown error's own flag, through the describer", async () => {
    const thrown = (_target: Target, signal: AbortSignal) =>
      new Promise<string>((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("never started"))),
      );
    const describeError = () => ({
      code: "cancelled",
      message: "x",
      serverNeverStarted: true as const,
    });

    const [result] = await fanOut([SLOW], thrown, { timeoutMs: SAME_TIMEOUT_MS, describeError });

    expect(result).toMatchObject({
      ok: false,
      error: { code: FAN_OUT_TIMEOUT_CODE, serverNeverStarted: true },
    });
  });
});
