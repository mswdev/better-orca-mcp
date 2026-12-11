import { describe, expect, it } from "vitest";
import { SANDBOX_LIMITS } from "../limits.js";
import type { GuestOutcome } from "../protocol.js";
import { failedBeforeStart, failure, outcomeOfGuest } from "./run-result.js";

describe("failure", () => {
  it("gives the engine's fixed words", () => {
    expect(failure("deadline")).toEqual({
      status: "failed",
      code: "deadline",
      message: "The script ran out of time.",
    });
  });

  it("redacts and bounds what the script threw", () => {
    const outcome = failure("script_error", `Error: token=abcdef123456 ${"x".repeat(2_000)}`);

    expect(outcome.status === "failed" && outcome.message).not.toContain("abcdef123456");
    expect(outcome.status === "failed" && outcome.message.length).toBeLessThanOrEqual(512);
  });
});

describe("failedBeforeStart", () => {
  it("has no calls, no output and no time", () => {
    expect(failedBeforeStart("busy")).toEqual({
      outcome: failure("busy"),
      calls: [],
      output: { lines: [], truncated: false },
      durationMs: 0,
    });
  });
});

describe("outcomeOfGuest", () => {
  it.each<[GuestOutcome, unknown]>([
    [{ status: "returned" }, { status: "completed" }],
    [
      { status: "returned", result: '{"a":[1]}' },
      { status: "completed", result: { a: [1] } },
    ],
    [{ status: "unreadable_result", problem: "too_large" }, failure("result_too_large")],
    [{ status: "unreadable_result", problem: "not_data" }, failure("result_not_data")],
    [
      { status: "threw", error: "InternalError: out of memory", limit: "memory" },
      failure("memory_limit"),
    ],
    [
      { status: "threw", error: "InternalError: stack overflow", limit: "stack" },
      failure("stack_limit"),
    ],
    [{ status: "threw", error: "TypeError: boom" }, failure("script_error", "TypeError: boom")],
    [
      { status: "syntax_error", error: "SyntaxError: x" },
      failure("syntax_error", "SyntaxError: x"),
    ],
    [{ status: "unsettled" }, failure("unsettled")],
    [{ status: "crashed", cause: "stack" }, failure("stack_limit")],
    [{ status: "crashed", cause: "engine" }, failure("sandbox_failed")],
    [{ status: "setup_failed" }, failure("sandbox_unavailable")],
    [{ status: "stopped" }, failure("sandbox_failed")],
  ])("reads %j", (guest, outcome) => {
    expect(outcomeOfGuest(guest, SANDBOX_LIMITS)).toEqual(outcome);
  });

  it("reads the result under the result bounds", () => {
    const small = { ...SANDBOX_LIMITS, resultBytes: 5, valueDepth: 1 };

    expect(outcomeOfGuest({ status: "returned", result: '"abcde"' }, small)).toEqual(
      failure("result_too_large"),
    );
    expect(outcomeOfGuest({ status: "returned", result: "[[]]" }, small)).toEqual(
      failure("result_not_data"),
    );
  });
});
