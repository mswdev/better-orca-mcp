/**
 * A chat's pending prompts: the approvals and questions its live agent waits on, read through
 * the policy gate (`read` calls only). Orca names them in the history page's
 * `actionablePromptIds`; each is then read whole with `agentSession.item`.
 */
import type { Target, TargetName } from "../../../../fleet/target.js";
import type { GatedCaller, GatedOutcome } from "../../gated-call.js";
import { callRuntimeGated } from "../runtime-operation.js";
import {
  type ApprovalBody,
  CHAT_HISTORY_OPERATION,
  CHAT_ITEM_OPERATION,
  type ChatItemAnswer,
  type QuestionBody,
} from "./chat-reads.js";

/** Orca's word for a prompt nobody has answered yet. */
const PENDING_STATE = "pending";

/** One pending prompt, as Orca reported it in this read. */
export interface ChatPrompt {
  /** Orca's id of the prompt's journal item. */
  readonly itemId: string;
  /** The item's revision when read: an answer names it, and Orca refuses one for a moved prompt. */
  readonly revision: number;
  /** True when Orca cut text in the item to fit its reply. */
  readonly isShortenedByOrca: boolean;
  readonly body: ApprovalBody | QuestionBody;
}

/** Which chat, on which target. */
export interface ChatScope {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  /** The chat's session id, from Orca's inventory. */
  readonly sessionId: string;
  /** Gives up on each call after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
}

/** What `agentSession.history` says of a chat's pending prompts. */
export interface PendingPromptIds {
  /** The chat's checkpoint, which an answer's envelope names; null when Orca gives none. */
  readonly fence: number | null;
  /** The ids of the prompts the chat's live agent waits on, in Orca's order. */
  readonly itemIds: readonly string[];
}

/**
 * The ids of a chat's pending prompts, with its checkpoint.
 *
 * @param caller - Who is calling, for which tool.
 * @param scope - The target and the chat.
 * @returns The ids, or the refusal; `not_supported` when the target's Orca does not report them.
 */
export async function readPendingPromptIds(
  caller: GatedCaller,
  scope: ChatScope,
): Promise<GatedOutcome<PendingPromptIds>> {
  const outcome = await callRuntimeGated(caller, {
    target: scope.target,
    operation: CHAT_HISTORY_OPERATION,
    params: { sessionId: scope.sessionId, direction: "tail", limit: 1 },
    ...(scope.timeoutMs === undefined ? {} : { timeoutMs: scope.timeoutMs }),
  });
  if (outcome.status !== "succeeded") {
    return outcome;
  }
  const { fence, actionablePromptIds } = outcome.answer.page;
  if (actionablePromptIds === undefined) {
    return notReported(outcome.target);
  }
  return { ...outcome, answer: { fence: fence ?? null, itemIds: actionablePromptIds } };
}

/**
 * One prompt of a chat, read whole, when it is still pending.
 *
 * @param caller - Who is calling, for which tool.
 * @param scope - The target and the chat.
 * @param itemId - Orca's id of the prompt, from {@link readPendingPromptIds}.
 * @returns The prompt, `undefined` when Orca has no such item or it is no longer a pending prompt,
 *   or the refusal.
 */
export async function readPendingPrompt(
  caller: GatedCaller,
  scope: ChatScope,
  itemId: string,
): Promise<GatedOutcome<ChatPrompt | undefined>> {
  const outcome = await callRuntimeGated(caller, {
    target: scope.target,
    operation: CHAT_ITEM_OPERATION,
    params: { sessionId: scope.sessionId, itemId },
    ...(scope.timeoutMs === undefined ? {} : { timeoutMs: scope.timeoutMs }),
  });
  if (outcome.status !== "succeeded") {
    return outcome;
  }
  return { ...outcome, answer: toPendingPrompt(outcome.answer.item) };
}

/** The item as a pending prompt, or `undefined` when it is none. */
function toPendingPrompt(item: ChatItemAnswer["item"]): ChatPrompt | undefined {
  if (item === null || !isPromptBody(item.body) || item.body.resolution.state !== PENDING_STATE) {
    return undefined;
  }
  return {
    itemId: item.itemId,
    revision: item.revision,
    isShortenedByOrca: item.shortened === true,
    body: item.body,
  };
}

/** Whether a journal entry is an approval or a question. */
function isPromptBody(
  body: NonNullable<ChatItemAnswer["item"]>["body"],
): body is ApprovalBody | QuestionBody {
  return body.kind === "approval" || body.kind === "question";
}

/** The refusal for an Orca that does not name a chat's pending prompts (one older than the pin). */
function notReported(target: TargetName): GatedOutcome<never> {
  return {
    status: "failed",
    target,
    failure: {
      code: "not_supported",
      message: "The target's Orca does not report a chat's pending prompts; answer them in Orca.",
      operation: CHAT_HISTORY_OPERATION.address,
      retryable: false,
    },
  };
}
