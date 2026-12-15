import type { Target } from "../../fleet/target.js";
import { findAgentInTerminal } from "../../policy/access/agents/agent-in-terminal.js";
import { callGated, type GatedCaller } from "../../policy/access/gated-call.js";
import {
  TERMINAL_SEND_OPERATION,
  type TerminalSendAnswer,
} from "../../policy/access/operations/messaging/terminal-send.js";
import { toKeyword } from "../../policy/access/untrusted-text.js";
import { toolErrorFromActionRefusal, withActionEffect } from "../_shared/action-errors.js";
import { ToolError } from "../_shared/tool-error.js";
import { INVENTORY_READ_TIMEOUT_MS } from "./agent-checks.js";

/**
 * Typing an answer into a terminal agent's prompt. Both forms use `terminal send` without its
 * agent-prompt path (text and Enter together), which Orca refuses at a permission prompt and
 * which pastes rather than types:
 * - A permission prompt is answered by one choice key, typed as is with no Enter: agent CLIs
 *   pick the option on the key alone (Claude Code: `1` yes, `2` yes and don't ask again, `3`
 *   no), and an Enter after it would reach whatever comes next.
 * - A question is answered by text typed as is, then one Enter to submit it, sent separately.
 *   Before the Enter, the inventory is read again: the Enter is sent only if a live agent is
 *   still reported in that terminal, because an Enter reaching a shell would run the text.
 * The only control character this tool ever sends is that one Enter (`\r`); client text holds
 * none.
 */

/** What the client asked to type. */
export type PromptAnswer =
  | { readonly kind: "choice"; readonly key: string }
  | { readonly kind: "text"; readonly text: string };

/** Where to type it. */
export interface AnswerTarget {
  readonly caller: GatedCaller;
  readonly target: Target;
  /** The agent's terminal handle, from the inventory. */
  readonly handle: string;
}

/** Said when the first input was refused. */
const NOTHING_TYPED_SENTENCE = "Nothing was typed.";
/** Said when the text went in but the Enter did not. */
const ENTER_NOT_SENT_SENTENCE = "The text was typed, but Enter was not sent.";

/**
 * Types the answer.
 *
 * @param where - The caller, target and terminal handle.
 * @param answer - The choice key or the text.
 * @returns The bytes Orca wrote in all.
 * @throws ToolError `input_refused` or Orca's error (`effect: none`) when nothing was typed; an
 *   error with `effect: partial` when the text was typed but the Enter was not sent; `effect:
 *   unknown` when the outcome of a send is unknown.
 */
export async function typeAnswer(where: AnswerTarget, answer: PromptAnswer): Promise<number> {
  const typed = answer.kind === "choice" ? answer.key : answer.text;
  const firstBytes = await sendFirstInput(where, typed);
  if (answer.kind === "choice") {
    return firstBytes;
  }
  await requireAgentStillThere(where);
  return firstBytes + (await sendEnter(where));
}

/** Types the key or the text; a refusal means nothing was typed. */
async function sendFirstInput(where: AnswerTarget, text: string): Promise<number> {
  const outcome = await callGated(where.caller, {
    target: where.target,
    operation: TERMINAL_SEND_OPERATION,
    input: { flags: { terminal: where.handle, text } },
  });
  if (outcome.status !== "succeeded") {
    const error = toolErrorFromActionRefusal(outcome);
    throw error.details.effect === "none"
      ? withActionEffect(error, "none", NOTHING_TYPED_SENTENCE)
      : error;
  }
  return acceptedBytes(outcome.answer, where, NOTHING_TYPED);
}

/** Refuses to send the Enter unless a live agent is still reported in the terminal. */
async function requireAgentStillThere(where: AnswerTarget): Promise<void> {
  const outcome = await findAgentInTerminal(where.caller, {
    target: where.target,
    terminalHandle: where.handle,
    timeoutMs: INVENTORY_READ_TIMEOUT_MS,
  });
  if (outcome.status === "succeeded" && outcome.answer !== undefined) {
    return;
  }
  throw new ToolError({
    code: "agent_not_live",
    message: `${ENTER_NOT_SENT_SENTENCE} Orca no longer reports a live agent in the terminal, or could not be read, so the Enter was withheld.`,
    target: where.target.name,
    retryable: false,
    effect: "partial",
  });
}

/** Sends the one Enter that submits the text. */
async function sendEnter(where: AnswerTarget): Promise<number> {
  const outcome = await callGated(where.caller, {
    target: where.target,
    operation: TERMINAL_SEND_OPERATION,
    input: { flags: { terminal: where.handle, enter: true } },
  });
  if (outcome.status !== "succeeded") {
    const error = toolErrorFromActionRefusal(outcome);
    const effect = error.details.effect === "none" ? "partial" : "unknown";
    const sentence =
      effect === "partial"
        ? ENTER_NOT_SENT_SENTENCE
        : "The text was typed; the Enter may or may not have been.";
    throw withActionEffect(error, effect, sentence);
  }
  return acceptedBytes(outcome.answer, where, ENTER_NOT_SENT);
}

/** What a refused send left: nothing typed, or the text typed without its Enter. */
interface RefusedSendEffect {
  readonly sentence: string;
  readonly effect: "none" | "partial";
}

/** Said when the first input was refused. */
const NOTHING_TYPED: RefusedSendEffect = { sentence: NOTHING_TYPED_SENTENCE, effect: "none" };
/** Said when the Enter was refused. */
const ENTER_NOT_SENT: RefusedSendEffect = { sentence: ENTER_NOT_SENT_SENTENCE, effect: "partial" };

/**
 * The bytes written by an accepted send. Orca can refuse input without an error: the answer then
 * says `accepted: false`, and nothing was written.
 */
function acceptedBytes(
  answer: TerminalSendAnswer,
  where: AnswerTarget,
  refused: RefusedSendEffect,
): number {
  const { send } = answer;
  if (send.accepted) {
    return send.bytesWritten;
  }
  const reason = send.refusedReason;
  throw new ToolError({
    code: "input_refused",
    message: `Orca refused the input. ${refused.sentence}`,
    target: where.target.name,
    ...(reason === undefined ? {} : { orcaCode: toKeyword(reason) }),
    retryable: false,
    effect: refused.effect,
  });
}
