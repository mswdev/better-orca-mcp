/**
 * TEST SUPPORT ONLY: a budget for answer text that remembers the most and the least it held, so a
 * test can show what a call took and that what it gave back never took the total below zero.
 */
import { AnswerBudget } from "../../backend/_shared/answer-budget.js";

/** A budget that remembers the most it held, and the least. */
export class WatchedBudget extends AnswerBudget {
  /** The most the budget held after any move. */
  peak = 0;
  /** The least the budget held after any move; below 0 only if something was given back twice. */
  lowest = 0;

  override move(target: string, holding: { from: number; to: number }): boolean {
    const moved = super.move(target, holding);
    this.peak = Math.max(this.peak, this.heldCharacters);
    this.lowest = Math.min(this.lowest, this.heldCharacters);
    return moved;
  }
}
