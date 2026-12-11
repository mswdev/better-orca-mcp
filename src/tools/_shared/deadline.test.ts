import { describe, expect, it } from "vitest";
import { Deadline, REAL_POLL_TIMING, realSleep, throwIfCancelled } from "./deadline.js";
import { ToolError } from "./tool-error.js";

describe("Deadline", () => {
  it("counts down on its clock and never below zero", () => {
    let now = 100;
    const deadline = new Deadline(50, () => now);

    const atStart = deadline.remainingMs();
    now = 130;
    const later = deadline.remainingMs();
    now = 200;

    expect([atStart, later, deadline.remainingMs(), deadline.hasPassed()]).toEqual([
      50,
      20,
      0,
      true,
    ]);
  });

  it("runs on the monotonic clock by default", () => {
    const deadline = REAL_POLL_TIMING.startDeadline(60_000);

    expect(deadline.hasPassed()).toBe(false);
    expect(deadline.remainingMs()).toBeLessThanOrEqual(60_000);
  });
});

describe("realSleep", () => {
  it("pauses for the time given", async () => {
    const started = performance.now();

    await realSleep(20);

    expect(performance.now() - started).toBeGreaterThanOrEqual(15);
  });

  it("ends at once when the signal aborts", async () => {
    const controller = new AbortController();
    const started = performance.now();

    const pause = realSleep(10_000, controller.signal);
    controller.abort();
    await pause;

    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("throwIfCancelled", () => {
  it("throws the cancelled error once the signal has aborted", () => {
    const controller = new AbortController();
    controller.abort();

    expect(() => throwIfCancelled(controller.signal)).toThrow(ToolError);
  });

  it("does nothing without a signal or before an abort", () => {
    expect(() => throwIfCancelled(undefined)).not.toThrow();
    expect(() => throwIfCancelled(new AbortController().signal)).not.toThrow();
  });
});
