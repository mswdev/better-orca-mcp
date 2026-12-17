/**
 * Shaping each target's answer in that target's own fan-out task.
 *
 * A tool that reads several targets turns each answer into what it shows (items, counts, a
 * summary). Done after the fan-out, that work waits for the slowest target and then runs for every
 * target at once, outside any answer turn. Done here, it runs in the microtasks that follow the
 * target's last call: an answer's run frees its turn only at the loop's next check phase
 * (`AnswerRun.close` in `backend/_shared/answer-turns.ts`), so the shaping runs inside the turn of
 * that target's last call that succeeded, and before the other targets have settled.
 */

import type { TargetName } from "../../fleet/target.js";
import type { GatedOutcome } from "../../policy/access/gated-call.js";
import type { GatedTargetTask } from "../../policy/access/gated-fan-out.js";

/**
 * Turns one target's answer into what a tool shows.
 *
 * @param answer - The target's answer, already parsed with its schema.
 * @param target - The target that gave it.
 * @returns What the tool shows for that target.
 */
export type AnswerShaper<Answer, Shaped> = (answer: Answer, target: TargetName) => Shaped;

/**
 * A fan-out task that shapes its target's answer as soon as that target's calls return, in the
 * same task. A refused or failed outcome is passed on as it is: it holds no answer to shape.
 *
 * @param task - The gated work for one target.
 * @param shape - What the tool shows of a target's answer.
 * @returns The task, with a shaped answer in place of the raw one.
 * @example
 * fanOutGatedTask(caller, scope, shapingEachTarget(readTarget, toItems), operation);
 */
export function shapingEachTarget<Answer, Shaped>(
  task: GatedTargetTask<Answer>,
  shape: AnswerShaper<Answer, Shaped>,
): GatedTargetTask<Shaped> {
  return async (caller, target) => withShapedAnswer(await task(caller, target), shape);
}

/**
 * An outcome with its answer shaped.
 *
 * @param outcome - One target's outcome.
 * @param shape - What the tool shows of a target's answer.
 * @returns A succeeded outcome with the shaped answer; any other outcome as it is.
 */
export function withShapedAnswer<Answer, Shaped>(
  outcome: GatedOutcome<Answer>,
  shape: AnswerShaper<Answer, Shaped>,
): GatedOutcome<Shaped> {
  if (outcome.status !== "succeeded") {
    return outcome;
  }
  return { ...outcome, answer: shape(outcome.answer, outcome.target) };
}
