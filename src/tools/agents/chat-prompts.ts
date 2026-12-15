/**
 * The pending prompts `orca_agent_read` shows for a chat that waits for a person: each approval
 * or question with the reference `orca_agent_respond` takes, its options with their ids, and its
 * text under `untrusted`. A read that fails leaves the rest of the result as it is and says why.
 */
import { z } from "zod";
import type { Target } from "../../fleet/target.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import type { GatedCaller, GatedOutcome, GatedRefusal } from "../../policy/access/gated-call.js";
import {
  type ChatPrompt,
  readPendingPrompt,
  readPendingPromptIds,
} from "../../policy/access/operations/chats/pending-prompts.js";
import { PromptViewSchema, viewPrompt } from "../../policy/access/operations/chats/prompt-view.js";
import { ToolErrorDetailsSchema, toolErrorFromRefusal } from "../_shared/tool-error.js";

/** The most pending prompts read and shown for one chat. */
export const MAX_PENDING_PROMPTS_SHOWN = 4;

/** The output fields for a chat's pending prompts. */
export const PendingPromptFieldsSchema = z.object({
  pendingPrompts: z
    .array(PromptViewSchema)
    .optional()
    .describe(
      "For a chat waiting for a person: the approvals and questions its agent waits on, oldest first as Orca lists them. Answer one with orca_agent_respond. Long text (what the agent would run, a plan, a question, an option's text) keeps its line feeds; every other control character, a carriage return included, and each Unicode line or paragraph separator (U+2028, U+2029) shows as U+FFFD.",
    ),
  pendingPromptsNotShown: z
    .number()
    .int()
    .optional()
    .describe("More pending prompts than are shown: answer these first, then read again."),
  pendingPromptsError: ToolErrorDetailsSchema.optional().describe(
    "Why the chat's pending prompts could not be read; the rest of the result is unaffected.",
  ),
});

/** The output fields for a chat's pending prompts. */
export type PendingPromptFields = z.infer<typeof PendingPromptFieldsSchema>;

/**
 * A chat's pending prompts, for a chat that waits for a person; nothing for any other agent.
 *
 * @param caller - Who is calling, for which tool.
 * @param target - The agent's target.
 * @param resolved - The agent, from a fresh inventory.
 * @returns The prompts shown (at most {@link MAX_PENDING_PROMPTS_SHOWN}), or why they could not be
 *   read. Never throws for a refusal.
 */
export async function readChatPrompts(
  caller: GatedCaller,
  target: Target,
  resolved: ResolvedAgent,
): Promise<PendingPromptFields> {
  const sessionId = resolved.selectors.orcaSessionId;
  const isWaitingChat =
    resolved.agent.kind === "chat" && resolved.agent.state === "waiting_for_user";
  if (!isWaitingChat || sessionId === undefined) {
    return {};
  }
  const scope = { target, sessionId };
  const ids = await readPendingPromptIds(caller, scope);
  if (ids.status !== "succeeded") {
    return errorFields(ids);
  }
  const shown = ids.answer.itemIds.slice(0, MAX_PENDING_PROMPTS_SHOWN);
  const outcomes = await Promise.all(shown.map((id) => readPendingPrompt(caller, scope, id)));
  const failure = outcomes.find(isRefusal);
  if (failure !== undefined) {
    return errorFields(failure);
  }
  const notShown = ids.answer.itemIds.length - shown.length;
  return {
    pendingPrompts: outcomes.flatMap(viewOf),
    ...(notShown > 0 ? { pendingPromptsNotShown: notShown } : {}),
  };
}

/** Said when not even one pending prompt fits the output limit. */
const PROMPT_TOO_LARGE_ERROR = {
  code: "not_supported",
  message:
    "The chat's pending prompt is larger than this server may return (ORCA_MCP_OUTPUT_LIMIT_BYTES): answer it in Orca.",
  retryable: false,
} as const;

/**
 * The fields with one prompt fewer, for a result over the output limit: the last prompt shown is
 * counted as not shown, and with none left, an error says so.
 *
 * @param fields - The prompt fields of a result too large to send.
 * @returns Smaller fields, or `undefined` when there is no prompt left to drop.
 */
export function withoutLastPrompt(fields: PendingPromptFields): PendingPromptFields | undefined {
  const shown = fields.pendingPrompts ?? [];
  if (shown.length === 0) {
    return undefined;
  }
  if (shown.length === 1) {
    return { pendingPromptsError: PROMPT_TOO_LARGE_ERROR };
  }
  const notShown = (fields.pendingPromptsNotShown ?? 0) + 1;
  return { pendingPrompts: shown.slice(0, -1), pendingPromptsNotShown: notShown };
}

/** Whether a read did not succeed. */
function isRefusal(outcome: GatedOutcome<ChatPrompt | undefined>): outcome is GatedRefusal {
  return outcome.status !== "succeeded";
}

/** The view of a prompt that is still pending; none for one that is not. */
function viewOf(outcome: GatedOutcome<ChatPrompt | undefined>) {
  return outcome.status === "succeeded" && outcome.answer !== undefined
    ? [viewPrompt(outcome.answer).view]
    : [];
}

/** Why the prompts could not be read, without the target, which the result names already. */
function errorFields(refusal: GatedRefusal): PendingPromptFields {
  const { target: _target, ...error } = toolErrorFromRefusal(refusal).details;
  return { pendingPromptsError: error };
}
