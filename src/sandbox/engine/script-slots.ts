/**
 * How many scripts run at once. Each script has a worker thread and an engine memory of its own,
 * so the server caps them; a script asked for while every slot is taken is refused as busy.
 */
import { MAX_CONCURRENT_SCRIPTS } from "../limits.js";

/** A fixed number of slots, taken and given back by runs. */
export class ScriptSlots {
  private taken = 0;

  /**
   * @param capacity - How many scripts may run at once.
   */
  constructor(private readonly capacity: number) {}

  /** How many scripts run now. */
  get runningCount(): number {
    return this.taken;
  }

  /**
   * Takes a slot if one is free.
   *
   * @returns True when the caller holds a slot and must {@link release} it.
   */
  tryAcquire(): boolean {
    if (this.taken >= this.capacity) {
      return false;
    }
    this.taken += 1;
    return true;
  }

  /** Gives a slot back. */
  release(): void {
    this.taken = Math.max(0, this.taken - 1);
  }
}

/** The server's slots, shared by every engine in the process. */
export const SERVER_SCRIPT_SLOTS = new ScriptSlots(MAX_CONCURRENT_SCRIPTS);
