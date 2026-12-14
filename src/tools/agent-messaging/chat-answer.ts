/**
 * Checking a client's answer to a chat's pending prompt against the prompt as Orca reported it in
 * the same call, and turning it into the answer Orca takes. Every id in the result is Orca's: the
 * client's prompt, question and option values are only compared with Orca's. The client's text
 * goes only into a question's answer text. Nothing here calls Orca: a refusal sends nothing.
 */

import type { QuestionAnswer } from "../../policy/access/operations/chats/chat-answers.js";
import type {
  ApprovalBody,
  PromptQuestion,
  QuestionBody,
} from "../../policy/access/operations/chats/chat-reads.js";
import type { ChatPrompt } from "../../policy/access/operations/chats/pending-prompts.js";
import {
  type AllowRefusal,
  isGrantingOption,
  promptQuestions,
} from "../../policy/access/operations/chats/prompt-view.js";
import { ToolError } from "../_shared/tool-error.js";

/** The longest text a client sends for one question, in UTF-8 bytes. */
export const MAX_CHAT_ANSWER_TEXT_BYTES = 8192;

/** Said when a check refused the answer. */
const NOTHING_SENT = "Nothing was sent.";

/** One question's answer as a client gives it. */
export interface ClientQuestionAnswer {
  /** The question's id, from orca_agent_read. */
  readonly question: string;
  /** The ids of the options picked. */
  readonly options?: readonly string[];
  /** The client's own words, for a question that takes them. */
  readonly text?: string;
}

/** A client's answer to a chat's prompt: one option, or answers per question. */
export interface ClientChatAnswer {
  /** The prompt reference, from orca_agent_read. */
  readonly prompt: string;
  readonly option?: string;
  readonly answers?: readonly ClientQuestionAnswer[];
}

/** The answer Orca takes, with Orca's ids. */
export type ChatAnswerPlan =
  | { readonly kind: "approval"; readonly optionId: string }
  | { readonly kind: "question"; readonly answers: readonly QuestionAnswer[] };

/**
 * The answer Orca takes for a prompt, or the refusal of one that does not fit it.
 *
 * @param prompt - The prompt, as read in this call.
 * @param answer - The client's answer.
 * @param allowRefusal - For an approval, why this server will not allow it, if it will not.
 * @returns The answer, with Orca's ids.
 * @throws ToolError `invalid_arguments` for an answer that does not fit the prompt, and
 *   `person_required` for allowing an approval this server will not allow; both `effect: none`.
 */
export function planChatAnswer(
  prompt: ChatPrompt,
  answer: ClientChatAnswer,
  allowRefusal: AllowRefusal | undefined,
): ChatAnswerPlan {
  if (prompt.body.kind === "approval") {
    return planApproval(prompt.body, answer, allowRefusal);
  }
  const answers = answer.answers ?? singleQuestionAnswer(prompt.body, answer.option);
  return { kind: "question", answers: planQuestions(promptQuestions(prompt.body), answers) };
}

/** An approval takes one offered option; one that grants only where this server may allow it. */
function planApproval(
  body: ApprovalBody,
  answer: ClientChatAnswer,
  allowRefusal: AllowRefusal | undefined,
): ChatAnswerPlan {
  if (answer.option === undefined) {
    throw mismatch("An approval takes `option`, one of its option ids, and no text or `answers`.");
  }
  const option = body.options.find((offered) => offered.id === answer.option);
  if (option === undefined) {
    throw mismatch(
      "The approval offers no option with that id; read it again with orca_agent_read.",
    );
  }
  if (isGrantingOption(option) && allowRefusal !== undefined) {
    throw personRequired(allowRefusal);
  }
  return { kind: "approval", optionId: option.id };
}

/** `option` alone answers a prompt that asks one question. */
function singleQuestionAnswer(
  body: QuestionBody,
  option: string | undefined,
): readonly ClientQuestionAnswer[] {
  const questions = promptQuestions(body);
  if (option === undefined || questions.length !== 1) {
    throw mismatch(
      `This prompt asks ${questions.length} questions: answer it with \`answers\`, one entry per question you answer.`,
    );
  }
  return [{ question: questions[0].id, options: [option] }];
}

/** One answer per question, in the prompt's order, each checked against its question. */
function planQuestions(
  questions: readonly PromptQuestion[],
  answers: readonly ClientQuestionAnswer[],
): QuestionAnswer[] {
  const byQuestion = new Map(answers.map((answer) => [answer.question, answer]));
  if (byQuestion.size !== answers.length) {
    throw mismatch("Answer each question once.");
  }
  const unknown = answers.find((answer) => !questions.some((q) => q.id === answer.question));
  if (unknown !== undefined) {
    throw mismatch("The prompt asks no question with that id; read it again with orca_agent_read.");
  }
  const planned = questions.map((question) => planQuestion(question, byQuestion.get(question.id)));
  if (planned.every((answer) => answer.optionIds.length === 0 && answer.other === undefined)) {
    throw mismatch("Answer at least one question.");
  }
  return planned;
}

/** One question's answer with Orca's ids, or its refusal. */
function planQuestion(
  question: PromptQuestion,
  answer: ClientQuestionAnswer | undefined,
): QuestionAnswer {
  const picked = answer?.options ?? [];
  const optionIds = picked.map((id) => findOffered(question, id));
  const text = answer?.text;
  if (text !== undefined && question.freeTextQuestionId === undefined) {
    throw mismatch("A question that takes no text was given `text`; pick one of its options.");
  }
  const count = optionIds.length + (text === undefined ? 0 : 1);
  if (count === 0 && question.skippable !== true) {
    throw mismatch("Every question that cannot be skipped needs an answer.");
  }
  if (count > 1 && !question.multiSelect) {
    throw mismatch("A question that takes one answer was given more than one.");
  }
  return text === undefined
    ? { questionId: question.id, optionIds }
    : { questionId: question.id, optionIds, other: text };
}

/** Orca's id of an offered option, or the refusal of one the question does not offer. */
function findOffered(question: PromptQuestion, id: string): string {
  const option = question.options.find((offered) => offered.id === id);
  if (option === undefined) {
    throw mismatch("A question offers no option with that id; read it again with orca_agent_read.");
  }
  return option.id;
}

/** The words for each reason this server will not allow an approval. */
const ALLOW_REFUSAL_MESSAGES: Readonly<Record<AllowRefusal, string>> = {
  person_only: "The agent lets only a person allow this approval.",
  not_shown_whole:
    "This server could not show all of this approval as Orca reported it (text was cut, removed or hidden), so it will not allow it.",
  unknown_subject:
    "This approval asks about something this server does not show, so it will not allow it.",
};

/** The refusal of allowing an approval this server will not allow. */
function personRequired(reason: AllowRefusal): ToolError {
  return new ToolError({
    code: "person_required",
    message: `${ALLOW_REFUSAL_MESSAGES[reason]} Allow it in Orca, or refuse it here. ${NOTHING_SENT}`,
    retryable: false,
    effect: "none",
  });
}

/** The refusal of an answer that does not fit the prompt. */
function mismatch(message: string): ToolError {
  return new ToolError({
    code: "invalid_arguments",
    message: `${message} ${NOTHING_SENT}`,
    retryable: false,
    effect: "none",
  });
}
