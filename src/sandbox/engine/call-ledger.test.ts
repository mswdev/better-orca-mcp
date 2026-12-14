import { describe, expect, it } from "vitest";
import { CallLedger } from "./call-ledger.js";

const WAITING_REFUSAL = { code: "script_stopped", message: "Ended." };

/** A clock the test moves by hand. */
function manualClock(): { now: number; read: () => number } {
  const clock = { now: 0, read: () => clock.now };
  return clock;
}

describe("CallLedger", () => {
  it("records a call as running before it ends, then how it ended", () => {
    const clock = manualClock();
    const ledger = new CallLedger(clock.read);
    clock.now = 5;

    ledger.open({ sequence: 1, function: "run", arguments: ["local", "cli:worktree list"] });
    const whileRunning = ledger.records(WAITING_REFUSAL);
    clock.now = 12;
    ledger.close(1, { status: "succeeded", note: { class: "read" } });

    expect(whileRunning).toEqual([
      {
        sequence: 1,
        function: "run",
        arguments: ["local", "cli:worktree list"],
        status: "running",
        startedAfterMs: 5,
      },
    ]);
    expect(ledger.records(WAITING_REFUSAL)).toEqual([
      {
        sequence: 1,
        function: "run",
        arguments: ["local", "cli:worktree list"],
        status: "succeeded",
        startedAfterMs: 5,
        durationMs: 7,
        note: { class: "read" },
      },
    ]);
  });

  it("changes a call only once, and ignores a call it never opened", () => {
    const ledger = new CallLedger(() => 0);
    ledger.open({ sequence: 1, function: "targets" });

    ledger.close(1, { status: "failed", error: { code: "x", message: "first" } });
    ledger.close(1, { status: "succeeded" });
    ledger.close(2, { status: "succeeded" });

    expect(ledger.records(WAITING_REFUSAL)).toMatchObject([{ sequence: 1, status: "failed" }]);
    expect(ledger.size).toBe(1);
  });

  it("records a refused call in its place", () => {
    const ledger = new CallLedger(() => 0);
    ledger.open({ sequence: 1, function: "targets" });

    ledger.refuse(
      { sequence: 2, function: "describe" },
      { code: "invalid_arguments", message: "No." },
    );

    expect(
      ledger.records(WAITING_REFUSAL).map((record) => [record.sequence, record.status]),
    ).toEqual([
      [1, "running"],
      [2, "refused"],
    ]);
  });

  it("records a call that waits for its turn, then runs from when its turn came", () => {
    const clock = manualClock();
    const ledger = new CallLedger(clock.read);
    clock.now = 2;

    ledger.queue({ sequence: 1, function: "targets" });
    clock.now = 10;
    ledger.start(1);
    ledger.start(1);
    ledger.start(2);
    clock.now = 15;
    ledger.close(1, { status: "succeeded" });

    expect(ledger.records(WAITING_REFUSAL)).toEqual([
      { sequence: 1, function: "targets", status: "succeeded", startedAfterMs: 10, durationMs: 5 },
    ]);
  });

  it("reports a call still waiting as refused, with how long it waited, and never closes it", () => {
    const clock = manualClock();
    const ledger = new CallLedger(clock.read);
    ledger.queue({ sequence: 1, function: "describe", arguments: ["cli:x"] });
    ledger.close(1, { status: "succeeded" });
    clock.now = 4;

    expect(ledger.records(WAITING_REFUSAL)).toEqual([
      {
        sequence: 1,
        function: "describe",
        arguments: ["cli:x"],
        status: "refused",
        startedAfterMs: 0,
        durationMs: 4,
        error: WAITING_REFUSAL,
      },
    ]);
  });
});
