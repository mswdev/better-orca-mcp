/**
 * Paces the work of checking one target's stream frames for secrets, so that a target's Orca
 * cannot, by sending stream frames, keep this process's event loop busy long enough to fail its
 * health probe.
 *
 * Every subscription of one target shares one {@link FramePacer}. Each subscription's frames wait
 * in its own {@link WaitingLine}, in order, and the pacer takes turns between the lines. A turn
 * handles frames worth at most {@link TurnSettings.turnBudgetMs}, or one frame if that frame alone
 * costs more. Then the target's frames wait for {@link TurnSettings.pauseFactor} times what the
 * turn cost. A frame's cost is the larger of its estimate and the time spent on it, weighing
 * included, so the pause holds on a slower host as well. Whether a frame may wait at all is
 * decided on its estimate alone ({@link WaitingLine.hasRoomFor}).
 */

/** A clock and a timer the pacer reads; tests pass their own. */
export interface PacerClock {
  /** Milliseconds, with a fraction, from any fixed start. */
  now(): number;
  /** Runs `callback` once after `delayMs`; the returned function cancels it. */
  schedule(callback: () => void, delayMs: number): () => void;
}

/** One waiting frame, as the pacer sees it. */
export interface PacedFrame {
  /** Its estimated cost, in milliseconds. */
  readonly estimateMs: number;
  /** Time already spent on it before its turn, such as weighing it when it arrived. */
  readonly spentMs: number;
  /** Takes it out of its line and handles it. Called once; it must not throw. */
  handle(): void;
}

/** The pacer's view of one subscription's waiting frames. */
export interface PacedQueue {
  /** The oldest waiting frame, left in place, or `undefined` when none waits. */
  peek(): PacedFrame | undefined;
}

/** How long a turn may run, and how long the target's frames wait after one. */
export interface TurnSettings {
  /** The most cost in one turn, in milliseconds, unless its one frame costs more. */
  readonly turnBudgetMs: number;
  /** How many times a turn's cost the target's frames wait after it. */
  readonly pauseFactor: number;
}

/** A frame's size, as the redactor counts it. */
export interface FrameSize {
  readonly rows: number;
  readonly characters: number;
}

/** The weights of a frame's estimated cost. */
export interface FrameWeights {
  /** Estimated cost of one row, in microseconds. */
  readonly microsPerRow: number;
  /** Estimated cost of one character, in microseconds. */
  readonly microsPerCharacter: number;
  /** Estimated cost of any frame, however small, in microseconds. */
  readonly microsPerFrame: number;
}

/** What one stream frame may hold, what it is estimated to cost, and how much may wait. */
export interface FrameLimits extends FrameWeights {
  /** The most rows a frame is checked with. */
  readonly maxRows: number;
  /** The most characters a frame is checked with, keys included. */
  readonly maxCharacters: number;
  /** The most estimated cost one subscription's waiting frames may add up to, in milliseconds. */
  readonly maxWaitingMs: number;
  /** The most memory one subscription's waiting frames may be estimated to hold, in bytes. */
  readonly maxWaitingBytes: number;
}

/** A frame's estimated cost and memory, and the time spent weighing it. */
export interface FrameWeight {
  readonly estimateMs: number;
  readonly bytes: number;
  readonly spentMs: number;
}

/** How many times a turn's cost a target's frames wait after it: a sixth of the loop at most. */
export const PAUSE_FACTOR = 5;
/** A turn's budget, in milliseconds: a hundred or so of Orca's small frames. */
export const TURN_BUDGET_MS = 100;
/** The turns of every target. */
export const DEFAULT_TURN_SETTINGS: TurnSettings = {
  turnBudgetMs: TURN_BUDGET_MS,
  pauseFactor: PAUSE_FACTOR,
};

/** The most rows a frame is checked with. */
const FRAME_MAX_ROWS = 256 * 1024;
/** The most characters a frame is checked with: Orca's own ceiling for one reply, 4 MiB. */
const FRAME_MAX_CHARACTERS = 4 * 1024 * 1024;
/** The weights of the costliest shapes measured, with a margin. */
const MEASURED_WEIGHTS: FrameWeights = {
  microsPerRow: 1.6,
  microsPerCharacter: 0.15,
  microsPerFrame: 30,
};
/** The small frames an honest opening may have behind it, beside its frame at the bounds. */
const WAITING_SMALL_FRAMES = 256;
/** The size of one of those small frames: larger than any one worktree's or chat's measured. */
const SMALL_FRAME: FrameSize = { rows: 256, characters: 4096 };

/** Microseconds in a millisecond. */
const MICROS_PER_MILLISECOND = 1000;
/** Memory a waiting frame is estimated to hold for each character: a two-byte string's. */
const BYTES_PER_CHARACTER = 2;
/** Memory a waiting frame is estimated to hold for each row: an object's or array's slot. */
const BYTES_PER_ROW = 64;

/**
 * A frame's estimated cost to check and pass on, in milliseconds.
 *
 * @param size - The frame's rows and characters, as the redactor counts them.
 * @param weights - The weights.
 * @returns The estimate.
 * @example frameEstimateMs({ rows: 1000, characters: 0 }, DEFAULT_FRAME_LIMITS) // 1.63
 */
export function frameEstimateMs(size: FrameSize, weights: FrameWeights): number {
  const micros =
    weights.microsPerFrame +
    size.rows * weights.microsPerRow +
    size.characters * weights.microsPerCharacter;
  return micros / MICROS_PER_MILLISECOND;
}

/**
 * The memory a waiting frame is estimated to hold, in bytes.
 *
 * @param size - The frame's rows and characters, as the redactor counts them.
 * @returns The estimate.
 */
export function frameBytes(size: FrameSize): number {
  return size.characters * BYTES_PER_CHARACTER + size.rows * BYTES_PER_ROW;
}

/**
 * Limits for frames of at most `maxRows` rows and `maxCharacters` characters, with the measured
 * weights. One subscription's waiting frames may hold one frame at the bounds and
 * {@link WAITING_SMALL_FRAMES} small frames behind it: an honest opening and the burst after it.
 *
 * @param maxRows - The most rows a frame is checked with.
 * @param maxCharacters - The most characters a frame is checked with.
 * @returns The limits.
 */
export function frameLimitsFor(maxRows: number, maxCharacters: number): FrameLimits {
  const atTheBounds: FrameSize = { rows: maxRows, characters: maxCharacters };
  const estimateMs = (size: FrameSize) => frameEstimateMs(size, MEASURED_WEIGHTS);
  return {
    ...MEASURED_WEIGHTS,
    maxRows,
    maxCharacters,
    maxWaitingMs: estimateMs(atTheBounds) + WAITING_SMALL_FRAMES * estimateMs(SMALL_FRAME),
    maxWaitingBytes: frameBytes(atTheBounds) + WAITING_SMALL_FRAMES * frameBytes(SMALL_FRAME),
  };
}

/** The limits of every stream frame. */
export const DEFAULT_FRAME_LIMITS: FrameLimits = frameLimitsFor(
  FRAME_MAX_ROWS,
  FRAME_MAX_CHARACTERS,
);

/**
 * The clock that reads `performance.now()` and schedules with `setTimeout`. Its timer does not
 * keep the process alive.
 */
export const SYSTEM_PACER_CLOCK: PacerClock = {
  now: () => performance.now(),
  schedule: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/** A frame in a line: what the pacer sees, its memory, and what it carries. */
interface LineFrame<Entry> extends PacedFrame {
  readonly bytes: number;
  readonly entry: Entry;
}

/**
 * One subscription's waiting frames, in order, with their summed estimates and memory.
 *
 * @typeParam Entry - What a frame carries to its handler.
 */
export class WaitingLine<Entry> implements PacedQueue {
  private readonly frames: LineFrame<Entry>[] = [];
  private estimateMs = 0;
  private bytes = 0;

  /**
   * @param handleEntry - Handles a frame's entry in its turn; it must not throw.
   */
  constructor(private readonly handleEntry: (entry: Entry) => void) {}

  /** {@inheritDoc PacedQueue.peek} */
  peek(): PacedFrame | undefined {
    return this.frames[0];
  }

  /**
   * Whether one more frame keeps the line within the limits' waiting cost and memory.
   *
   * @param weight - The frame's weight.
   * @param limits - The limits.
   * @returns True when it fits.
   */
  hasRoomFor(weight: FrameWeight, limits: FrameLimits): boolean {
    const isWithinCost = this.estimateMs + weight.estimateMs <= limits.maxWaitingMs;
    return isWithinCost && this.bytes + weight.bytes <= limits.maxWaitingBytes;
  }

  /**
   * Puts a frame at the end of the line.
   *
   * @param entry - What it carries.
   * @param weight - Its weight.
   */
  push(entry: Entry, weight: FrameWeight): void {
    const frame: LineFrame<Entry> = { ...weight, entry, handle: () => this.handleFirst(frame) };
    this.frames.push(frame);
    this.estimateMs += weight.estimateMs;
    this.bytes += weight.bytes;
  }

  /** Drops every waiting frame. */
  clear(): void {
    this.frames.length = 0;
    this.estimateMs = 0;
    this.bytes = 0;
  }

  /** Takes the first frame, which the pacer just peeked at, out of the line and handles it. */
  private handleFirst(frame: LineFrame<Entry>): void {
    this.frames.shift();
    this.estimateMs -= frame.estimateMs;
    this.bytes -= frame.bytes;
    this.handleEntry(frame.entry);
  }
}

/** A line with a frame waiting, and that frame. */
interface WaitingFrame {
  readonly queue: PacedQueue;
  readonly frame: PacedFrame;
}

/**
 * One target's pacer. A subscription adds its line, calls {@link FramePacer.wake} when a frame
 * joins it, and removes it when it stops.
 */
export class FramePacer {
  private readonly queues: PacedQueue[] = [];
  private readyAt = Number.NEGATIVE_INFINITY;
  private nextIndex = 0;
  private isInTurn = false;
  private cancelTimer: (() => void) | undefined;

  /**
   * @param settings - The turn budget and the pause factor.
   * @param clock - The clock and timer, which a subscription also reads to time its weighing.
   */
  constructor(
    private readonly settings: TurnSettings,
    readonly clock: PacerClock = SYSTEM_PACER_CLOCK,
  ) {}

  /**
   * Takes a subscription's line into the turns.
   *
   * @param queue - The line; adding it twice has no effect.
   */
  add(queue: PacedQueue): void {
    if (!this.queues.includes(queue)) {
      this.queues.push(queue);
    }
  }

  /**
   * Leaves a subscription's line out of later turns. With no line left, a scheduled turn is
   * cancelled; the pause still holds for the next frame.
   *
   * @param queue - The line.
   */
  remove(queue: PacedQueue): void {
    const index = this.queues.indexOf(queue);
    if (index >= 0) {
      this.queues.splice(index, 1);
    }
    if (this.queues.length === 0) {
      this.cancelTimer?.();
      this.cancelTimer = undefined;
    }
  }

  /**
   * A frame is waiting: runs a turn now if the pause is over and no turn is running, or makes
   * sure one runs when it is. A frame that arrives during a turn joins that turn or a later one.
   */
  wake(): void {
    if (this.isInTurn || this.cancelTimer !== undefined) {
      return;
    }
    const waitMs = this.readyAt - this.clock.now();
    if (waitMs > 0) {
      this.cancelTimer = this.clock.schedule(() => this.onPauseOver(), waitMs);
      return;
    }
    this.runTurn();
  }

  /** The pause is over. */
  private onPauseOver(): void {
    this.cancelTimer = undefined;
    this.wake();
  }

  /** Runs one turn, starts the pause it earned, and schedules the next turn if frames wait. */
  private runTurn(): void {
    this.isInTurn = true;
    let spentMs = 0;
    try {
      spentMs = this.handleTurn();
    } finally {
      this.isInTurn = false;
      this.readyAt = this.clock.now() + this.settings.pauseFactor * spentMs;
    }
    if (this.nextWaiting() !== undefined) {
      this.wake();
    }
  }

  /** Handles frames, line after line, while they fit the turn's budget; returns their cost. */
  private handleTurn(): number {
    let spentMs = 0;
    let waiting = this.nextWaiting();
    while (waiting !== undefined && this.fitsTurn(waiting.frame, spentMs)) {
      this.nextIndex = this.queues.indexOf(waiting.queue) + 1;
      spentMs += this.charge(waiting.frame);
      waiting = this.nextWaiting();
    }
    return spentMs;
  }

  /** The turn's first frame always fits; a later one only within the budget. */
  private fitsTurn(frame: PacedFrame, spentMs: number): boolean {
    return spentMs === 0 || spentMs + frame.estimateMs <= this.settings.turnBudgetMs;
  }

  /** Handles one frame and returns its cost: its estimate, or the time spent on it if longer. */
  private charge(frame: PacedFrame): number {
    const started = this.clock.now();
    frame.handle();
    return Math.max(frame.estimateMs, frame.spentMs + (this.clock.now() - started));
  }

  /** The first line, in turn after the last one served, with a frame waiting. */
  private nextWaiting(): WaitingFrame | undefined {
    // Past the end, `slice(start)` is empty and `slice(0, start)` is every line.
    const start = this.nextIndex;
    const inTurn = [...this.queues.slice(start), ...this.queues.slice(0, start)];
    for (const queue of inTurn) {
      const frame = queue.peek();
      if (frame !== undefined) {
        return { queue, frame };
      }
    }
    return undefined;
  }
}
