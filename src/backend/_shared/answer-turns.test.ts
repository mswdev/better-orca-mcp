import { describe, expect, it, vi } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { ANSWER_CANCELLED_MESSAGE } from "./answer-limits.js";
import {
  type AnswerRun,
  type AnswerStep,
  AnswerTurnDroppedError,
  AnswerTurns,
  LIGHT_TIME_BUDGET_MS,
  MIN_STEP_GAP_MS,
  POLL_PHASES_BETWEEN_STEPS,
  STEP_GAP_SHARE,
  type TurnRecord,
} from "./answer-turns.js";

/** A clock the test moves. */
class ManualClock {
  ms = 0;
  readonly now = () => this.ms;
}

/** A timer the test fires. */
interface ManualTimer {
  readonly due: number;
  readonly callback: () => void;
}

/** A hop scheduler and a timer the test drives one callback at a time. */
class ManualHops {
  readonly queue: (() => void)[] = [];
  readonly timers: ManualTimer[] = [];
  readonly schedule = (callback: () => void) => {
    this.queue.push(callback);
  };
  readonly delay = (ms: number, callback: () => void) => {
    this.timers.push({ due: this.clock.ms + ms, callback });
  };

  /** @param clock - The clock a timer moves to its due time when it fires. */
  constructor(private readonly clock: ManualClock) {}

  /** Runs the oldest scheduled hop, then lets the microtasks it started finish. */
  async runOne(): Promise<void> {
    const next = this.queue.shift();
    if (next === undefined) {
      throw new Error("no hop is scheduled");
    }
    next();
    await flushMicrotasks();
  }

  /** Fires the oldest timer, moving the clock to its due time. */
  async fireTimer(): Promise<void> {
    const timer = this.timers.shift();
    if (timer === undefined) {
      throw new Error("no timer is set");
    }
    this.clock.ms = Math.max(this.clock.ms, timer.due);
    timer.callback();
    await flushMicrotasks();
  }

  /** Runs hops, and fires timers once no hop is scheduled, until neither is left. */
  async runAll(): Promise<void> {
    await flushMicrotasks();
    while (this.queue.length > 0 || this.timers.length > 0) {
      await (this.queue.length > 0 ? this.runOne() : this.fireTimer());
    }
  }
}

/** Lets every queued microtask run. */
async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await Promise.resolve();
  }
}

/** Sequencer, hops, timers, clock and the record. */
function harness() {
  const clock = new ManualClock();
  const hops = new ManualHops(clock);
  const turns = new AnswerTurns({ hop: hops.schedule, now: clock.now, delay: hops.delay });
  const records: TurnRecord[] = [];
  turns.watch((record) => records.push(record));
  return { turns, hops, clock, records };
}

/** The grants in a record, as `run:step`. */
function grants(records: readonly TurnRecord[]): string[] {
  return records.flatMap((record) =>
    record.kind === "grant" ? [`${record.run}:${record.step}`] : [],
  );
}

/** A call, for the errors a run names. */
const CALL = {
  target: parseTargetName("alpha"),
  operation: parseOperationAddress("cli:worktree list"),
};

/** Asks for each step in order, as a call does; returns when the last one is granted. */
async function steps(run: AnswerRun, names: readonly AnswerStep[]): Promise<void> {
  for (const name of names) {
    await run.turn(name);
  }
}

describe("AnswerTurns", () => {
  it("never grants a turn from the caller's own stack", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();

    void run.turn("count-and-parse");
    await flushMicrotasks();

    expect(records).toEqual([]);
    expect(hops.queue).toHaveLength(1);
  });

  it("lets the loop hop twice between the end of one step and the start of the next", async () => {
    const { turns, hops, records } = harness();
    const first = turns.open();
    const second = turns.open();

    void first.turn("count-and-parse");
    void second.turn("count-and-parse");
    await hops.runOne();
    await hops.runOne();

    expect(grants(records)).toEqual(["1:count-and-parse"]);
    await hops.runOne();
    const hopsBefore = records.flatMap((record) =>
      record.kind === "grant" ? [record.hopsSincePrevious] : [],
    );
    expect(hopsBefore).toEqual([undefined, POLL_PHASES_BETWEEN_STEPS]);
  });

  it("waits 5% of a step's hold after a step of 100 ms or more, besides the hops", async () => {
    const { turns, hops, clock, records } = harness();
    const first = turns.open();
    const second = turns.open();
    first.markHeavy();
    second.markHeavy();
    void first.turn("backend-redaction").then(() => {
      clock.ms += 1000;
    });
    void second.turn("backend-redaction");

    await hops.runOne();
    await hops.runOne();
    await hops.runOne();

    expect(records.filter((record) => record.kind === "step-end")).toEqual([
      { kind: "step-end", run: 1, heldMs: 1000, gapMs: 1000 * STEP_GAP_SHARE },
    ]);
    expect(grants(records)).toEqual(["1:backend-redaction"]);
    expect(hops.queue).toHaveLength(0);
    expect(hops.timers.map((timer) => timer.due)).toEqual([1000 + 1000 * STEP_GAP_SHARE]);
    await hops.fireTimer();
    expect(grants(records)).toEqual(["1:backend-redaction"]);
    await hops.runOne();
    expect(grants(records)).toEqual(["1:backend-redaction", "2:backend-redaction"]);
    expect(records.at(-1)).toMatchObject({ kind: "grant", hopsSincePrevious: 3 });
  });

  it("keeps the hops alone after a step that held the loop for less than 100 ms", async () => {
    const { turns, hops, clock, records } = harness();
    const first = turns.open();
    const second = turns.open();
    const shortestGappedHoldMs = MIN_STEP_GAP_MS / STEP_GAP_SHARE;
    void first.turn("count-and-parse").then(() => {
      clock.ms += shortestGappedHoldMs - 1;
    });
    void second.turn("count-and-parse");

    await hops.runOne();
    await hops.runOne();
    await hops.runOne();

    expect(records.filter((record) => record.kind === "step-end")).toEqual([
      { kind: "step-end", run: 1, heldMs: shortestGappedHoldMs - 1, gapMs: 0 },
    ]);
    expect(grants(records)).toEqual(["1:count-and-parse", "2:count-and-parse"]);
    expect(hops.timers).toEqual([]);
  });

  it("keys the gap on the hold, not the run's class: a light step that held 200 ms waits 10 ms", async () => {
    const { turns, hops, clock, records } = harness();
    const light = turns.open();
    const next = turns.open();
    void light.turn("count-and-parse").then(() => {
      clock.ms += 200;
    });
    void next.turn("count-and-parse");

    await hops.runAll();

    expect(records.filter((record) => record.kind === "step-end").at(0)).toEqual({
      kind: "step-end",
      run: 1,
      heldMs: 200,
      gapMs: 10,
    });
    expect(grants(records)).toEqual(["1:count-and-parse", "2:count-and-parse"]);
    expect(clock.ms).toBe(210);
  });

  it("grants from the second hop when the gap has passed during the hops", async () => {
    const { turns, hops, clock, records } = harness();
    const first = turns.open();
    const second = turns.open();
    void first.turn("result").then(() => {
      clock.ms += 1000;
    });
    void second.turn("result");

    await hops.runOne();
    await hops.runOne();
    clock.ms += 1000 * STEP_GAP_SHARE;
    await hops.runOne();

    expect(grants(records)).toEqual(["1:result", "2:result"]);
    expect(hops.timers).toEqual([]);
  });

  it("gives every step of a heavy run a grant of its own, in the order asked", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();
    run.markHeavy();

    void steps(run, ["count-and-parse", "backend-redaction", "result"]);
    await hops.runAll();

    expect(grants(records)).toEqual(["1:count-and-parse", "1:backend-redaction", "1:result"]);
  });

  it("runs a light run's steps in two grants: the backend's, then the gate's", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();

    void steps(run, ["count-and-parse", "backend-redaction", "result"]).then(() =>
      steps(run, ["gate-redaction", "tool-output"]),
    );
    await hops.runAll();

    expect(grants(records)).toEqual(["1:count-and-parse", "1:gate-redaction"]);
    expect(records.filter((record) => record.kind === "step")).toHaveLength(3);
  });

  it("grants light runs before heavy ones, the oldest run first in each class", async () => {
    const { turns, hops, records } = harness();
    const heavy = turns.open();
    heavy.markHeavy();
    const olderLight = turns.open();
    const newerLight = turns.open();

    void heavy.turn("count-and-parse");
    void newerLight.turn("count-and-parse");
    void olderLight.turn("count-and-parse");
    await hops.runAll();

    expect(grants(records)).toEqual([
      "2:count-and-parse",
      "3:count-and-parse",
      "1:count-and-parse",
    ]);
  });

  it("lines heavy runs up by when each first asked as heavy, not by when it opened", async () => {
    const { turns, hops, records } = harness();
    const openedEarly = turns.open();
    const openedLate = turns.open();
    openedLate.markHeavy();
    void openedLate.turn("count-and-parse");
    openedEarly.markHeavy();
    void openedEarly.turn("count-and-parse");

    await hops.runAll();

    expect(grants(records)).toEqual(["2:count-and-parse", "1:count-and-parse"]);
  });

  it("keeps a heavy run's place for its later steps, ahead of heavy runs that asked after it", async () => {
    const { turns, hops, records } = harness();
    const openedEarly = turns.open();
    const openedLate = turns.open();
    openedLate.markHeavy();
    void steps(openedLate, ["count-and-parse", "backend-redaction", "result"]);
    await hops.runOne();
    openedEarly.markHeavy();
    void openedEarly.turn("count-and-parse");

    await hops.runAll();

    expect(grants(records)).toEqual([
      "2:count-and-parse",
      "2:backend-redaction",
      "2:result",
      "1:count-and-parse",
    ]);
  });

  it("gives a waiting heavy step its turn once light work has had its time in a row", async () => {
    const { turns, hops, clock, records } = harness();
    const heavy = turns.open();
    heavy.markHeavy();
    const lights = [turns.open(), turns.open(), turns.open()];
    void heavy.turn("result");
    for (const light of lights) {
      void light.turn("result");
    }
    await flushMicrotasks();

    await hops.runOne();
    clock.ms += LIGHT_TIME_BUDGET_MS;
    await hops.runAll();

    expect(grants(records)).toEqual(["2:result", "1:result", "3:result", "4:result"]);
  });

  it("starves no call: the older call finishes its steps, then the newer one runs its own", async () => {
    const { turns, hops, records } = harness();
    const runs = [turns.open(), turns.open()];
    for (const run of runs) {
      run.markHeavy();
      void steps(run, ["count-and-parse", "result"]);
    }

    await hops.runAll();

    expect(grants(records)).toEqual([
      "1:count-and-parse",
      "1:result",
      "2:count-and-parse",
      "2:result",
    ]);
  });

  it("goes idle when nothing waits, and enters through the check phase again", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();
    run.markHeavy();

    void steps(run, ["result"]);
    await hops.runAll();
    void run.turn("gate-redaction");
    await hops.runAll();

    const hopsBefore = records.flatMap((record) =>
      record.kind === "grant" ? [record.hopsSincePrevious] : [],
    );
    expect(hopsBefore).toEqual([undefined, undefined]);
  });

  it("keeps granting when an observer throws", async () => {
    const { turns, hops, records } = harness();
    turns.watch(() => {
      throw new Error("observer failed");
    });

    void turns.open().turn("result");
    await hops.runAll();

    expect(grants(records)).toEqual(["1:result"]);
  });

  it("stops telling an observer once it is removed, and ignores a second removal", async () => {
    const { turns, hops } = harness();
    const seen: TurnRecord[] = [];
    const stop = turns.watch((record) => seen.push(record));

    stop();
    stop();
    void turns.open().turn("result");
    await hops.runAll();

    expect(seen).toEqual([]);
  });
});

describe("AnswerRun", () => {
  it("drops a waiting step with the call's non-retryable cancellation error", async () => {
    const { turns, hops } = harness();
    const controller = new AbortController();
    const run = turns.open(controller.signal);
    run.bind(CALL);

    const waiting = run.turn("gate-redaction");
    controller.abort();
    await hops.runAll();

    await expect(waiting).rejects.toMatchObject({
      code: "cancelled",
      retryable: false,
      message: ANSWER_CANCELLED_MESSAGE,
    });
  });

  it("never runs a step asked for after the call was cancelled", async () => {
    const { turns } = harness();
    const controller = new AbortController();
    controller.abort();
    const run = turns.open(controller.signal);

    run.bind(CALL);

    await expect(run.turn("result")).rejects.toMatchObject({ code: "cancelled" });
  });

  it("drops with its own error when no backend named the call", async () => {
    const { turns } = harness();
    const controller = new AbortController();
    const run = turns.open(controller.signal);

    controller.abort();

    await expect(run.turn("result")).rejects.toMatchObject({ reason: "cancelled" });
  });

  it("drops a waiting step when closed, and every step asked for after", async () => {
    const { turns, hops } = harness();
    const run = turns.open();
    run.bind(CALL);

    const waiting = run.turn("gate-redaction");
    run.close();
    await hops.runAll();

    await expect(waiting).rejects.toBeInstanceOf(AnswerTurnDroppedError);
    await expect(run.turn("tool-output")).rejects.toMatchObject({ reason: "closed" });
  });

  it("frees what it keeps once, at the next check phase after it closes", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();
    const release = vi.fn();
    run.keep(release);

    run.close();
    run.close();
    expect(release).not.toHaveBeenCalled();
    await hops.runAll();

    expect(release).toHaveBeenCalledOnce();
    expect(records).toEqual([{ kind: "release", run: 1 }]);
  });

  it("frees anything kept after it closed at once", () => {
    const { turns } = harness();
    const run = turns.open();
    const later = vi.fn();

    run.close();
    run.keep(later);

    expect(later).toHaveBeenCalledOnce();
  });

  it("holds its slot through the last step's work when closed in that step's microtasks", async () => {
    const { turns, hops, records } = harness();
    const run = turns.open();
    run.markHeavy();
    run.keep(() => undefined);

    void run
      .turn("tool-output")
      .then(() => run.close())
      .then(() => {
        records.push({ kind: "step", run: run.id, step: "tool-output" });
      });
    await hops.runAll();

    expect(records.map((record) => record.kind)).toEqual(["grant", "step", "step-end", "release"]);
  });

  it("gives the turn back when its step throws", async () => {
    const { turns, hops, records } = harness();
    const failing = turns.open();
    const next = turns.open();

    void failing
      .turn("backend-redaction")
      .then(() => {
        throw new Error("redaction failed");
      })
      .catch(() => undefined);
    void next.turn("backend-redaction");
    await hops.runAll();

    expect(grants(records)).toEqual(["1:backend-redaction", "2:backend-redaction"]);
  });

  it("names its call once", async () => {
    const { turns } = harness();
    const controller = new AbortController();
    const run = turns.open(controller.signal);

    run.bind(CALL);
    run.bind({ ...CALL, target: parseTargetName("beta") });
    controller.abort();

    await expect(run.turn("result")).rejects.toMatchObject({ target: "alpha" });
  });

  it("is granted on the real loop through setImmediate by default", async () => {
    const run = new AnswerTurns().open();

    await run.turn("result");

    run.close();
    expect(run.isHeavy).toBe(false);
  });
});
