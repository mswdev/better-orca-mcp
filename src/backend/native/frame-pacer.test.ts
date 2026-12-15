import { afterEach, describe, expect, it, vi } from "vitest";
import { ManualPacerClock } from "../../test-support/native/manual-pacer-clock.js";
import {
  DEFAULT_FRAME_LIMITS,
  type FrameLimits,
  FramePacer,
  type FrameWeight,
  frameBytes,
  frameEstimateMs,
  frameLimitsFor,
  SYSTEM_PACER_CLOCK,
  type TurnSettings,
  WaitingLine,
} from "./frame-pacer.js";

const SETTINGS: TurnSettings = { turnBudgetMs: 100, pauseFactor: 5 };

/** A weight with only an estimate. */
function costing(estimateMs: number, spentMs = 0): FrameWeight {
  return { estimateMs, bytes: 0, spentMs };
}

/** A pacer over a manual clock, with lines that record what they handled. */
function pacerRig(settings: TurnSettings = SETTINGS) {
  const clock = new ManualPacerClock();
  const pacer = new FramePacer(settings, clock);
  const handled: string[] = [];
  const line = (handleMs = 0) => {
    const waiting = new WaitingLine<string>((entry) => {
      clock.spend(handleMs);
      handled.push(entry);
    });
    pacer.add(waiting);
    return waiting;
  };
  return { clock, pacer, handled, line };
}

describe("frame estimates", () => {
  it("weighs a frame by its rows and characters, with a cost for any frame", () => {
    const weights = { microsPerRow: 2, microsPerCharacter: 0.5, microsPerFrame: 10 };

    const estimate = frameEstimateMs({ rows: 100, characters: 1000 }, weights);

    expect(estimate).toBeCloseTo((10 + 200 + 500) / 1000);
  });

  it("estimates a frame's memory from its characters and rows", () => {
    expect(frameBytes({ rows: 1, characters: 10 })).toBe(84);
  });

  it("lets one line hold a frame at the bounds and the small frames behind it", () => {
    const limits = frameLimitsFor(1000, 10_000);

    const atTheBounds = frameEstimateMs({ rows: 1000, characters: 10_000 }, limits);
    const small = frameEstimateMs({ rows: 256, characters: 4096 }, limits);

    expect(limits.maxWaitingMs).toBeCloseTo(atTheBounds + 256 * small);
    expect(limits.maxWaitingBytes).toBe(
      frameBytes({ rows: 1000, characters: 10_000 }) +
        256 * frameBytes({ rows: 256, characters: 4096 }),
    );
  });

  it("bounds every stream frame to 256 Ki rows and 4 Mi characters", () => {
    expect(DEFAULT_FRAME_LIMITS).toMatchObject({ maxRows: 262_144, maxCharacters: 4_194_304 });
  });
});

describe("WaitingLine", () => {
  const LIMITS: FrameLimits = { ...DEFAULT_FRAME_LIMITS, maxWaitingMs: 10, maxWaitingBytes: 100 };

  it("has room while the summed estimates and memory stay within the limits", () => {
    const line = new WaitingLine<string>(() => undefined);
    line.push("a", { estimateMs: 6, bytes: 60, spentMs: 0 });

    expect(line.hasRoomFor({ estimateMs: 4, bytes: 40, spentMs: 0 }, LIMITS)).toBe(true);
    expect(line.hasRoomFor({ estimateMs: 5, bytes: 0, spentMs: 0 }, LIMITS)).toBe(false);
    expect(line.hasRoomFor({ estimateMs: 0, bytes: 41, spentMs: 0 }, LIMITS)).toBe(false);
  });

  it("hands its frames over in order, and makes room as each is handled", () => {
    const handled: string[] = [];
    const line = new WaitingLine<string>((entry) => handled.push(entry));
    line.push("a", { estimateMs: 6, bytes: 60, spentMs: 1 });
    line.push("b", { estimateMs: 4, bytes: 40, spentMs: 0 });

    const first = line.peek();
    first?.handle();

    expect(first).toMatchObject({ estimateMs: 6, spentMs: 1 });
    expect(handled).toEqual(["a"]);
    expect(line.peek()).toMatchObject({ estimateMs: 4 });
    expect(line.hasRoomFor({ estimateMs: 6, bytes: 60, spentMs: 0 }, LIMITS)).toBe(true);
  });

  it("drops every frame on clear", () => {
    const line = new WaitingLine<string>(() => undefined);
    line.push("a", { estimateMs: 10, bytes: 100, spentMs: 0 });

    line.clear();

    expect(line.peek()).toBeUndefined();
    expect(line.hasRoomFor({ estimateMs: 10, bytes: 100, spentMs: 0 }, LIMITS)).toBe(true);
  });
});

describe("FramePacer", () => {
  it("handles a frame at once when no pause is running", () => {
    const { pacer, handled, line } = pacerRig();
    const waiting = line();

    waiting.push("a", costing(10));
    pacer.wake();

    expect(handled).toEqual(["a"]);
  });

  it("holds the next frame for five times the last turn's cost", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line();
    waiting.push("a", costing(10));
    pacer.wake();

    waiting.push("b", costing(10));
    pacer.wake();
    clock.advance(49);
    const beforeThePause = [...handled];
    clock.advance(1);

    expect(beforeThePause).toEqual(["a"]);
    expect(handled).toEqual(["a", "b"]);
  });

  it("charges the time handling took when it is longer than the estimate", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line(30);
    waiting.push("a", costing(10));
    pacer.wake();

    waiting.push("b", costing(10));
    pacer.wake();
    clock.advance(149);
    const beforeThePause = [...handled];
    clock.advance(1);

    expect(beforeThePause).toEqual(["a"]);
    expect(handled).toEqual(["a", "b"]);
  });

  it("charges the time spent weighing a frame before its turn", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line(5);
    waiting.push("a", costing(10, 20));
    pacer.wake();

    waiting.push("b", costing(10));
    pacer.wake();
    clock.advance(124);
    const beforeThePause = [...handled];
    clock.advance(1);

    expect(beforeThePause).toEqual(["a"]);
    expect(handled).toEqual(["a", "b"]);
  });

  it("handles small frames in one turn while they fit its budget, and holds the one that would not", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line();
    for (const entry of ["a", "b", "c"]) {
      waiting.push(entry, costing(40));
    }

    pacer.wake();
    const firstTurn = [...handled];
    clock.advance(400);

    expect(firstTurn).toEqual(["a", "b"]);
    expect(handled).toEqual(["a", "b", "c"]);
  });

  it("handles one frame alone when it costs more than the turn's budget", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line();
    waiting.push("large", costing(500));
    waiting.push("small", costing(1));

    pacer.wake();
    const firstTurn = [...handled];
    clock.advance(2499);
    const beforeThePause = [...handled];
    clock.advance(1);

    expect(firstTurn).toEqual(["large"]);
    expect(beforeThePause).toEqual(["large"]);
    expect(handled).toEqual(["large", "small"]);
  });

  it("takes turns between a target's lines, so one stream's frames cannot starve another's", () => {
    const { clock, pacer, handled, line } = pacerRig({ turnBudgetMs: 1, pauseFactor: 5 });
    const first = line();
    const second = line();
    first.push("first-1", costing(10));
    first.push("first-2", costing(10));
    second.push("second-1", costing(10));
    second.push("second-2", costing(10));

    pacer.wake();
    clock.advance(1000);

    expect(handled).toEqual(["first-1", "second-1", "first-2", "second-2"]);
  });

  it("lets a frame that arrives during a turn join it", () => {
    const clock = new ManualPacerClock();
    const pacer = new FramePacer(SETTINGS, clock);
    const handled: string[] = [];
    const waiting: WaitingLine<string> = new WaitingLine<string>((entry) => {
      handled.push(entry);
      if (entry === "a") {
        waiting.push("joined", costing(10));
        pacer.wake();
      }
    });
    pacer.add(waiting);

    waiting.push("a", costing(10));
    pacer.wake();

    expect(handled).toEqual(["a", "joined"]);
  });

  it("schedules one turn for the end of the pause however often it is woken", () => {
    const { clock, pacer, line } = pacerRig();
    const waiting = line();
    waiting.push("a", costing(10));
    pacer.wake();

    waiting.push("b", costing(10));
    pacer.wake();
    pacer.wake();

    expect(clock.pendingTimers).toBe(1);
  });

  it("cancels the scheduled turn when its last line leaves, and keeps the pause for the next", () => {
    const { clock, pacer, handled, line } = pacerRig();
    const waiting = line();
    waiting.push("a", costing(10));
    pacer.wake();
    waiting.push("b", costing(10));
    pacer.wake();

    pacer.remove(waiting);
    const afterLeaving = clock.pendingTimers;
    const next = line();
    next.push("c", costing(10));
    pacer.wake();
    const atOnce = [...handled];
    clock.advance(50);

    expect(afterLeaving).toBe(0);
    expect(atOnce).toEqual(["a"]);
    expect(handled).toEqual(["a", "c"]);
  });

  it("keeps a line added twice once, and ignores removing a line it does not have", () => {
    const { clock, pacer, handled, line } = pacerRig({ turnBudgetMs: 1, pauseFactor: 5 });
    const waiting = line();
    pacer.add(waiting);
    pacer.remove(new WaitingLine<string>(() => undefined));
    waiting.push("a", costing(10));
    waiting.push("b", costing(10));

    pacer.wake();
    const firstTurn = [...handled];
    clock.advance(50);

    expect(firstTurn).toEqual(["a"]);
    expect(handled).toEqual(["a", "b"]);
  });

  it("ends a turn whose frame throws, so later turns still run", () => {
    const clock = new ManualPacerClock();
    const pacer = new FramePacer(SETTINGS, clock);
    const handled: string[] = [];
    const waiting = new WaitingLine<string>((entry) => {
      if (entry === "bad") {
        throw new Error("broken handler");
      }
      handled.push(entry);
    });
    pacer.add(waiting);
    waiting.push("bad", costing(10));

    expect(() => pacer.wake()).toThrow("broken handler");
    waiting.push("good", costing(10));
    pacer.wake();

    expect(handled).toEqual(["good"]);
  });
});

describe("SYSTEM_PACER_CLOCK", () => {
  afterEach(() => vi.useRealTimers());

  it("reads a clock that does not go back", () => {
    const first = SYSTEM_PACER_CLOCK.now();

    expect(SYSTEM_PACER_CLOCK.now()).toBeGreaterThanOrEqual(first);
  });

  it("runs a scheduled callback once it is due, unless it is cancelled", () => {
    vi.useFakeTimers();
    const ran: string[] = [];
    SYSTEM_PACER_CLOCK.schedule(() => ran.push("kept"), 10);
    const cancel = SYSTEM_PACER_CLOCK.schedule(() => ran.push("cancelled"), 10);

    cancel();
    vi.advanceTimersByTime(10);

    expect(ran).toEqual(["kept"]);
  });
});
