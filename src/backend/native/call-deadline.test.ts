import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTargetName } from "../../fleet/target.js";
import type { CallContext } from "../_shared/error-shaping.js";
import { CallDeadline } from "./call-deadline.js";

const CONTEXT: CallContext = {
  target: parseTargetName("harness"),
  operation: { surface: "rpc", name: "status.get" },
};
const TIMEOUT_MS = 1_000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("CallDeadline", () => {
  it("aborts with a timeout once the time runs out", () => {
    const deadline = new CallDeadline(TIMEOUT_MS);

    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.abortError(CONTEXT)).toMatchObject({ code: "timeout", target: "harness" });
  });

  it("aborts as cancelled when the caller cancels", () => {
    const caller = new AbortController();
    const deadline = new CallDeadline(TIMEOUT_MS, caller.signal);

    caller.abort();
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.abortError(CONTEXT).code).toBe("cancelled");
  });

  it("starts aborted when the caller has already cancelled", () => {
    const deadline = new CallDeadline(TIMEOUT_MS, AbortSignal.abort());

    expect(deadline.signal.aborted).toBe(true);
    expect(deadline.abortError(CONTEXT).code).toBe("cancelled");
  });

  it("hands out the time left, never less than one millisecond", () => {
    const fresh = new CallDeadline(TIMEOUT_MS);
    const spent = new CallDeadline(0);

    expect(fresh.remainingMs()).toBeLessThanOrEqual(TIMEOUT_MS);
    expect(fresh.remainingMs()).toBeGreaterThan(0);
    expect(spent.remainingMs()).toBe(1);
  });

  it("stops the clock and ignores the caller once disposed", () => {
    const caller = new AbortController();
    const deadline = new CallDeadline(TIMEOUT_MS, caller.signal);

    deadline.dispose();
    caller.abort();
    vi.advanceTimersByTime(TIMEOUT_MS);

    expect(deadline.signal.aborted).toBe(false);
  });
});
