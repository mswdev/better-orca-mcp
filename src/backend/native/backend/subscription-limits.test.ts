import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backoffDelayMs,
  DEFAULT_SUBSCRIPTION_LIMITS,
  type SubscriptionLimits,
  waitUnlessAborted,
} from "./subscription-limits.js";

const LIMITS: SubscriptionLimits = {
  ...DEFAULT_SUBSCRIPTION_LIMITS,
  initialBackoffMs: 100,
  maxBackoffMs: 300,
};

afterEach(() => {
  vi.useRealTimers();
});

describe("backoffDelayMs", () => {
  it("redials at once first, then doubles up to the cap", () => {
    const delays = [0, 1, 2, 3, 4].map((attempt) => backoffDelayMs(attempt, LIMITS));

    expect(delays).toEqual([0, 100, 200, 300, 300]);
  });
});

describe("waitUnlessAborted", () => {
  it("waits for the delay", async () => {
    vi.useFakeTimers();
    let isDone = false;

    const waiting = waitUnlessAborted(100, new AbortController().signal).then(() => {
      isDone = true;
    });
    await vi.advanceTimersByTimeAsync(99);
    const isDoneEarly = isDone;
    await vi.advanceTimersByTimeAsync(1);
    await waiting;

    expect(isDoneEarly).toBe(false);
    expect(isDone).toBe(true);
  });

  it("ends early when the signal aborts", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();

    const waiting = waitUnlessAborted(10_000, controller.signal);
    controller.abort();

    await expect(waiting).resolves.toBeUndefined();
  });

  it("returns at once for no delay or an aborted signal", async () => {
    await expect(waitUnlessAborted(0, new AbortController().signal)).resolves.toBeUndefined();
    await expect(waitUnlessAborted(10_000, AbortSignal.abort())).resolves.toBeUndefined();
  });
});
