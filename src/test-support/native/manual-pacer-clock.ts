import type { PacerClock } from "../../backend/native/frame-pacer.js";

/** A scheduled callback, and when it is due. */
interface Timer {
  readonly dueAt: number;
  readonly callback: () => void;
  isCancelled: boolean;
}

/**
 * A {@link PacerClock} that moves only when a test moves it, so pauses are exact. A test can also
 * make handling take time with {@link ManualPacerClock.spend}.
 */
export class ManualPacerClock implements PacerClock {
  private nowMs = 0;
  private readonly timers: Timer[] = [];

  /** {@inheritDoc PacerClock.now} */
  now(): number {
    return this.nowMs;
  }

  /** {@inheritDoc PacerClock.schedule} */
  schedule(callback: () => void, delayMs: number): () => void {
    const timer: Timer = { dueAt: this.nowMs + delayMs, callback, isCancelled: false };
    this.timers.push(timer);
    return () => {
      timer.isCancelled = true;
    };
  }

  /** How many scheduled callbacks have not run and were not cancelled. */
  get pendingTimers(): number {
    return this.timers.filter((timer) => !timer.isCancelled).length;
  }

  /**
   * Moves the clock on without running anything, as handling that takes time does.
   *
   * @param ms - How far.
   */
  spend(ms: number): void {
    this.nowMs += ms;
  }

  /**
   * Moves the clock on, running each callback that falls due, in order.
   *
   * @param ms - How far.
   */
  advance(ms: number): void {
    const until = this.nowMs + ms;
    let due = this.nextDue(until);
    while (due !== undefined) {
      this.timers.splice(this.timers.indexOf(due), 1);
      this.nowMs = Math.max(this.nowMs, due.dueAt);
      due.callback();
      due = this.nextDue(until);
    }
    this.nowMs = until;
  }

  /** The earliest live timer due by `until`. */
  private nextDue(until: number): Timer | undefined {
    const live = this.timers.filter((timer) => !timer.isCancelled && timer.dueAt <= until);
    return live.sort((first, second) => first.dueAt - second.dueAt)[0];
  }
}
