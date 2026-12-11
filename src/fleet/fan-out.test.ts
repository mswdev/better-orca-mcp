import { describe, expect, it } from "vitest";
import { FAN_OUT_TIMEOUT_CODE, fanOut } from "./fan-out.js";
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

  it("gives up on a target at its timeout and aborts its signal, without waiting", async () => {
    let abortedSignal: AbortSignal | undefined;
    const task = (target: Target, signal: AbortSignal) => {
      if (target.name === "slow") {
        abortedSignal = signal;
        return new Promise<string>(() => {});
      }
      return Promise.resolve("ok");
    };

    const results = await fanOut([SLOW, FAST], task, { timeoutMs: 50 });

    expect(results[0]).toEqual({
      target: "slow",
      ok: false,
      error: { code: FAN_OUT_TIMEOUT_CODE, message: "The target did not answer within 50 ms." },
    });
    expect(results[1]).toEqual({ target: "fast", ok: true, value: "ok" });
    expect(abortedSignal?.aborted).toBe(true);
  });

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
