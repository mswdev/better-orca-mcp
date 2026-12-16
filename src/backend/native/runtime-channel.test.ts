import { describe, expect, it } from "vitest";
import { ConcurrencyLimiter, QueueWaitAbortedError } from "../_shared/concurrency-limiter.js";
import { CallDeadline } from "./call-deadline.js";
import { holdForPart, holdToSend, RequestNotSentError } from "./runtime-channel.js";

const TARGET = "harness";
/** Long enough that no deadline in these tests fires by itself. */
const LONG_MS = 10_000;

/** A limiter whose only slot is held, and a deadline its caller cancels. */
function fullLimiter() {
  const limiter = new ConcurrencyLimiter(1);
  const caller = new AbortController();
  const deadline = new CallDeadline(LONG_MS, caller.signal);
  return { limiter, caller, deadline };
}

describe("holdToSend", () => {
  it("says the request was not sent when the wait for a slot is stopped", async () => {
    const { limiter, caller, deadline } = fullLimiter();
    const release = await limiter.hold(TARGET);

    const waiting = holdToSend(limiter, TARGET, deadline);
    caller.abort();

    await expect(waiting).rejects.toBeInstanceOf(RequestNotSentError);
    release();
    deadline.dispose();
  });

  it("passes any other failure on as it is", async () => {
    const failure = new Error("not a wait");
    const limiter = { hold: () => Promise.reject(failure) } as unknown as ConcurrencyLimiter;
    const deadline = new CallDeadline(LONG_MS);

    await expect(holdToSend(limiter, TARGET, deadline)).rejects.toBe(failure);
    deadline.dispose();
  });
});

describe("holdForPart", () => {
  it("passes a stopped wait on as it is: the call has run by then", async () => {
    const { limiter, caller, deadline } = fullLimiter();
    const release = await limiter.hold(TARGET);

    const waiting = holdForPart(limiter, TARGET, deadline);
    caller.abort();

    await expect(waiting).rejects.toBeInstanceOf(QueueWaitAbortedError);
    release();
    deadline.dispose();
  });
});
