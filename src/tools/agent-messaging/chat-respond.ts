/**
 * `orca_agent_respond` for a chat: answers its pending approval or question through Orca's
 * structured methods, bound to the prompt the caller read.
 *
 * Order, all in one tool call: resolve the agent (two reads); read the chat's pending prompt ids
 * and the named prompt (two `read` calls), and refuse unless it is still pending at the revision
 * the caller read; ask the gate whether this caller may answer that kind of prompt (an approval
 * is `exec`, a plain question's answer `message`); check the answer against the prompt; send it
 * with a fresh operation id; read the agent once more. Only the answer call writes.
 */
import type { Target } from "../../fleet/target.js";
import {
  AgentNotFoundError,
  type ResolvedAgent,
  resolveAgent,
} from "../../policy/access/agents/agent-resolution.js";
import type { GatedCaller, GatedOutcome, GatedRefusal } from "../../policy/access/gated-call.js";
import {
  type AnsweredPrompt,
  buildApprovalParams,
  buildQuestionParams,
  type MutationAnswer,
  RESPOND_TO_APPROVAL_OPERATION,
  RESPOND_TO_QUESTION_OPERATION,
} from "../../policy/access/operations/chats/chat-answers.js";
import {
  type ChatPrompt,
  type ChatScope,
  type PendingPromptIds,
  readPendingPrompt,
  readPendingPromptIds,
} from "../../policy/access/operations/chats/pending-prompts.js";
import {
  parsePromptReference,
  promptQuestions,
  SINGLE_QUESTION_ID,
  toShownPromptReference,
  viewPrompt,
} from "../../policy/access/operations/chats/prompt-view.js";
import {
  authorizeRuntimeGated,
  callRuntimeGated,
} from "../../policy/access/operations/runtime-operation.js";
import { toUntrustedIdentifier } from "../../policy/access/untrusted-text.js";
import { toolErrorFromActionRefusal, toolErrorFromCheckRefusal } from "../_shared/action-errors.js";
import { ToolError, type ToolErrorCode } from "../_shared/tool-error.js";
import {
  type AgentStateOutput,
  argumentMismatchError,
  findNamedAgent,
  INVENTORY_READ_TIMEOUT_MS,
  requireChatSessionId,
  toAgentStateOutput,
  unsupportedKindError,
} from "./agent-checks.js";
import { type ChatAnswerPlan, type ClientChatAnswer, planChatAnswer } from "./chat-answer.js";

/** Said when a check or Orca's refusal left the prompt unanswered. */
const NOT_ANSWERED = "Nothing was answered.";

/** Orca's code for a client that may not reach chats (`structured-agent-session-gate.ts`). */
const STRUCTURED_SESSION_UNSUPPORTED = "structured_agent_session_unsupported";

/**
 * What to do after an answer whose outcome is unknown. Once Orca has recorded an answer the prompt
 * is no longer pending, so this tool refuses another answer to it before sending anything. Should
 * two answers still reach Orca, it applies one: a retry with a new operation id and the same
 * choice has no second effect, and a different choice is refused (`resolvedWithSameChoice`,
 * `structured-agent-session-turns-prompt.ts`).
 */
export const UNKNOWN_ANSWER_SENTENCE =
  "Read the chat with orca_agent_read before answering again: once Orca has recorded an answer the prompt is no longer pending and this tool refuses another answer to it, and Orca never applies two answers to one prompt.";

/** Orca's refusal codes that mean the prompt moved on: answered, withdrawn or changed. */
const PROMPT_MOVED_CODES: ReadonlySet<string> = new Set([
  "agent_session_item_revision_stale",
  "agent_session_already_resolved",
]);

/** Said when Orca refused the answer because the prompt moved on. */
const PROMPT_MOVED_MESSAGE =
  "Orca refused the answer: the prompt was answered or changed meanwhile. Read it again with orca_agent_read.";

/** Orca's code for an answer that does not fit the prompt as it holds it; its reason says why. */
const OPERATION_INVALID_CODE = "agent_session_operation_invalid";

/** Orca's code for an operation whose outcome it could not learn. */
const OPERATION_UNKNOWN_CODE = "agent_session_operation_unknown";

/** Orca's refusals this tool words itself, whether they come in its answer or as an error. */
const WORDED_REFUSAL_CODES: ReadonlySet<string> = new Set([
  ...PROMPT_MOVED_CODES,
  OPERATION_INVALID_CODE,
  STRUCTURED_SESSION_UNSUPPORTED,
]);

/** Orca's refusal of an answer: its code, and for an invalid one, the reason. */
interface OrcaRefusal {
  readonly code: string;
  readonly details?: { readonly reason?: string };
}

/** The tool error, and its words, for each reason Orca gives for an invalid answer. */
const INVALID_ANSWER_REASONS: ReadonlyMap<string, { code: ToolErrorCode; message: string }> =
  new Map([
    [
      "promptGone",
      { code: "prompt_changed", message: "Orca no longer holds that prompt as pending." },
    ],
    ["promptOwnerEnded", { code: "agent_not_live", message: "The agent that asked has ended." }],
    [
      "optionRejected",
      { code: "invalid_arguments", message: "Orca found the answer does not fit the prompt." },
    ],
  ]);

/** Who answers, where, which agent. */
export interface ChatRespondContext {
  readonly caller: GatedCaller;
  /** A target from `resolveTarget`. */
  readonly target: Target;
  /** The agent reference, as the client sent it. */
  readonly reference: string;
}

/** The answer as sent: Orca's ids, and whether text went with each question's answer. */
export interface SentChatAnswer {
  readonly option?: string;
  readonly answers?: {
    options: string[];
    text: boolean;
    untrusted: { question?: string };
  }[];
}

/** What answering a chat reports. */
export interface ChatRespondResult {
  readonly prompt: "permission" | "question";
  readonly sent: SentChatAnswer;
  readonly after: "listed" | "not_listed" | "unread";
  readonly agentState?: AgentStateOutput;
}

/**
 * Answers a chat's pending prompt.
 *
 * @param context - Caller, target and the agent's reference.
 * @param answer - The client's answer: the prompt reference and an option or answers.
 * @returns What was sent and the agent's state at one read afterwards.
 * @throws ToolError for every refusal: each says what was done (`effect`).
 */
export async function respondInChat(
  context: ChatRespondContext,
  answer: ClientChatAnswer,
): Promise<ChatRespondResult> {
  const { caller, target } = context;
  const resolved = await findNamedAgent(caller, target, context.reference);
  const scope: ChatScope = {
    target,
    sessionId: requireChat(resolved),
    timeoutMs: INVENTORY_READ_TIMEOUT_MS,
  };
  const { prompt, answered } = await readNamedPrompt(caller, scope, answer.prompt);
  await authorizeAnswer(caller, { target, prompt, answered });
  const plan = planChatAnswer(prompt, answer, viewPrompt(prompt).allowRefusal);
  requireAccepted(await sendAnswer(caller, { target, answered, plan }));
  return {
    prompt: prompt.body.kind === "approval" ? "permission" : "question",
    sent: sentOf(plan),
    ...(await readAfter(context)),
  };
}

/** A chat's session id; any other agent is refused, naming the answer it takes. */
function requireChat(resolved: ResolvedAgent): string {
  if (resolved.agent.kind === "terminal") {
    throw argumentMismatchError(
      "This agent runs in a terminal: answer it with `choice` or `text`, not `prompt`. Nothing was sent.",
    );
  }
  if (resolved.agent.kind !== "chat") {
    throw unsupportedKindError(resolved);
  }
  return requireChatSessionId(resolved);
}

/** The named prompt, read now, and the ids an answer to it carries; refused unless unchanged. */
async function readNamedPrompt(
  caller: GatedCaller,
  scope: ChatScope,
  reference: string,
): Promise<{ prompt: ChatPrompt; answered: AnsweredPrompt }> {
  const named = parsePromptReference(reference);
  if (named === undefined) {
    throw argumentMismatchError(
      "`prompt` is not a prompt reference from orca_agent_read. Nothing was sent.",
    );
  }
  const ids = readOrThrow(await readPendingPromptIds(caller, scope));
  const prompt = await readListedPrompt(caller, { scope, ids, itemId: named.itemId });
  if (prompt.revision !== named.revision) {
    throw notAnswered("prompt_changed", promptChangedMessage(prompt));
  }
  const { itemId, revision } = prompt;
  return { prompt, answered: { sessionId: scope.sessionId, itemId, revision, fence: ids.fence } };
}

/** Where to read a listed prompt. */
interface ListedPromptLookup {
  readonly scope: ChatScope;
  readonly ids: PendingPromptIds;
  readonly itemId: string;
}

/** The prompt with that id, read now; refused unless the chat lists it as pending. */
async function readListedPrompt(
  caller: GatedCaller,
  lookup: ListedPromptLookup,
): Promise<ChatPrompt> {
  const { scope, ids, itemId } = lookup;
  if (ids.itemIds.length === 0) {
    throw notAnswered("agent_not_waiting", "The chat waits on no approval or question.");
  }
  const prompt = ids.itemIds.includes(itemId)
    ? readOrThrow(await readPendingPrompt(caller, scope, itemId))
    : undefined;
  if (prompt === undefined) {
    throw notAnswered(
      "prompt_changed",
      "The chat no longer waits on that prompt: it was answered or withdrawn. Read the chat again with orca_agent_read.",
    );
  }
  return prompt;
}

/** What the gate and the answer call need. */
interface AnswerScope {
  readonly target: Target;
  readonly answered: AnsweredPrompt;
}

/**
 * Asks the gate before the answer is checked, so a caller whose tier may not answer this kind of
 * prompt is refused, and audited, whatever it sent. An approval's class does not depend on its
 * parameters; a question's is asked with a plain answer, the only kind this tool sends.
 */
async function authorizeAnswer(
  caller: GatedCaller,
  scope: AnswerScope & { readonly prompt: ChatPrompt },
): Promise<void> {
  const { target, prompt, answered } = scope;
  const authorization =
    prompt.body.kind === "approval"
      ? await authorizeRuntimeGated(caller, { target, operation: RESPOND_TO_APPROVAL_OPERATION })
      : await authorizeRuntimeGated(caller, {
          target,
          operation: RESPOND_TO_QUESTION_OPERATION,
          params: buildQuestionParams(answered, [
            {
              questionId: promptQuestions(prompt.body)[0]?.id ?? SINGLE_QUESTION_ID,
              optionIds: [],
            },
          ]),
        });
  if (authorization.status !== "allowed") {
    throw toolErrorFromActionRefusal(authorization);
  }
}

/** Sends the answer, with a fresh operation id. */
function sendAnswer(
  caller: GatedCaller,
  scope: AnswerScope & { readonly plan: ChatAnswerPlan },
): Promise<GatedOutcome<MutationAnswer>> {
  const { target, answered, plan } = scope;
  if (plan.kind === "approval") {
    const params = buildApprovalParams(answered, plan.optionId);
    return callRuntimeGated(caller, { target, operation: RESPOND_TO_APPROVAL_OPERATION, params });
  }
  const params = buildQuestionParams(answered, plan.answers);
  return callRuntimeGated(caller, { target, operation: RESPOND_TO_QUESTION_OPERATION, params });
}

/** Returns when Orca accepted the answer; throws what it did otherwise. */
function requireAccepted(outcome: GatedOutcome<MutationAnswer>): void {
  if (outcome.status !== "succeeded") {
    throw answerFailureError(outcome);
  }
  if (!outcome.answer.ok) {
    throw refusedAnswerError(outcome.answer.refusal);
  }
}

/**
 * The error for Orca's refusal of the answer. Orca refuses an answer before it records it, so
 * nothing was answered, except for an operation whose outcome Orca could not learn
 * (`agent-session-refusal-notice.ts`: only that code is `outcomeUnknown`).
 */
function refusedAnswerError(refused: OrcaRefusal): ToolError {
  const { code } = refused;
  if (code === OPERATION_UNKNOWN_CODE) {
    return new ToolError({
      code: "orca_error",
      message: `Orca could not tell whether it recorded the answer. ${UNKNOWN_ANSWER_SENTENCE}`,
      retryable: false,
      effect: "unknown",
      orcaCode: code,
    });
  }
  if (code === STRUCTURED_SESSION_UNSUPPORTED) {
    return unsupportedError();
  }
  if (PROMPT_MOVED_CODES.has(code)) {
    return notAnswered("prompt_changed", PROMPT_MOVED_MESSAGE, code);
  }
  const reason = code === OPERATION_INVALID_CODE ? refused.details?.reason : undefined;
  const mapped = reason === undefined ? undefined : INVALID_ANSWER_REASONS.get(reason);
  if (mapped === undefined) {
    return notAnswered("orca_error", "Orca refused the answer.", code);
  }
  return notAnswered(mapped.code, `Orca refused the answer: ${mapped.message}`, code);
}

/** The error for an answer call that failed: Orca's refusal, or an outcome that may be unknown. */
function answerFailureError(failure: GatedRefusal): ToolError {
  const orcaCode = failure.status === "failed" ? failure.failure.orcaCode : undefined;
  if (orcaCode !== undefined && WORDED_REFUSAL_CODES.has(orcaCode)) {
    return refusedAnswerError({ code: orcaCode });
  }
  const error = toolErrorFromActionRefusal(failure);
  if (error.details.effect !== "unknown") {
    return error;
  }
  return new ToolError({
    ...error.details,
    message: `${error.details.message} ${UNKNOWN_ANSWER_SENTENCE}`,
  });
}

/** The answer of a read before the answer, or the error that stops the call. */
function readOrThrow<Answer>(outcome: GatedOutcome<Answer>): Answer {
  if (outcome.status === "succeeded") {
    return outcome.answer;
  }
  if (outcome.status === "failed" && outcome.failure.orcaCode === STRUCTURED_SESSION_UNSUPPORTED) {
    throw unsupportedError();
  }
  throw toolErrorFromCheckRefusal(outcome, NOT_ANSWERED);
}

/** The error for a target whose Orca does not let this server reach chats. */
function unsupportedError(): ToolError {
  return notAnswered(
    "not_supported",
    "The target's Orca does not let this server read or answer this chat (it may be older than this server, or the chat's agent may need a client this server is not). Answer it in Orca.",
    STRUCTURED_SESSION_UNSUPPORTED,
  );
}

/**
 * Says the prompt changed since it was read, quoting its new reference only when it is one this
 * server shows: Orca's item id is the target's text, and this message is this server's words.
 */
function promptChangedMessage(prompt: ChatPrompt): string {
  const reference = toShownPromptReference(prompt);
  const now = reference === undefined ? "." : `; it is now \`${reference}\`.`;
  return `The prompt changed since it was read${now} Read it again with orca_agent_read before answering.`;
}

/** A refusal that left the prompt unanswered. */
function notAnswered(code: ToolErrorCode, message: string, orcaCode?: string): ToolError {
  return new ToolError({
    code,
    message: `${message} ${NOT_ANSWERED}`,
    retryable: false,
    effect: "none",
    ...(orcaCode === undefined ? {} : { orcaCode }),
  });
}

/**
 * What was sent, with Orca's ids; the caller's text is never repeated. A question's id is the
 * agent's own and can be one the caller never sent (one question answered with `option`), so it
 * is shown under `untrusted`, as orca_agent_read shows it, and left out when it holds text this
 * server does not pass on.
 */
function sentOf(plan: ChatAnswerPlan): SentChatAnswer {
  if (plan.kind === "approval") {
    return { option: plan.optionId };
  }
  return {
    answers: plan.answers.map((answer) => {
      const question = toUntrustedIdentifier(answer.questionId);
      return {
        options: [...answer.optionIds],
        text: answer.other !== undefined,
        untrusted: question === undefined ? {} : { question },
      };
    }),
  };
}

/** One fresh read of the agent; never fails the call, which has already answered. */
async function readAfter(
  context: ChatRespondContext,
): Promise<Pick<ChatRespondResult, "after" | "agentState">> {
  try {
    const outcome = await resolveAgent(context.caller, {
      target: context.target,
      reference: context.reference,
      timeoutMs: INVENTORY_READ_TIMEOUT_MS,
    });
    if (outcome.status !== "succeeded") {
      return { after: "unread" };
    }
    return { after: "listed", agentState: toAgentStateOutput(outcome.answer) };
  } catch (error) {
    if (error instanceof AgentNotFoundError) {
      return { after: "not_listed" };
    }
    throw error;
  }
}
