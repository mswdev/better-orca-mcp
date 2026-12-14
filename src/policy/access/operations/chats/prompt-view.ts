/**
 * How the tools show a chat's pending prompt, and whether an approval may be allowed through this
 * server. Both `orca_agent_read` (which shows it) and `orca_agent_respond` (which answers it) build
 * the view with {@link viewPrompt} from Orca's answer in their own call, so the answer is judged
 * on what this server shows now, never on what a client says it saw.
 *
 * An approval may be allowed only when this server shows every word of it as Orca reported it:
 * nothing cut at a bound (by this server or by Orca), nothing removed by the redactor, no invisible
 * formatting that reorders or hides text, and no subject of a kind this server does not show.
 * Control characters are shown as U+FFFD: visible, so they hide nothing. Refusing it is always
 * possible.
 */
import { z } from "zod";
import { REDACTED, redactContentText } from "../../../../redaction.js";
import { boundText, toKeyword, toUntrustedIdentifier } from "../../untrusted-text.js";
import type { ApprovalBody, PromptOption, PromptQuestion, QuestionBody } from "./chat-reads.js";
import type { ChatPrompt } from "./pending-prompts.js";

/** The longest short field shown (a title, a label, a tool name, a path), in characters. */
export const MAX_PROMPT_NAME_LENGTH = 512;
/** The longest long field shown (a command, a question, a plan), in characters. */
export const MAX_PROMPT_TEXT_LENGTH = 4000;
/** The longest page address shown, in characters. */
export const MAX_PROMPT_URL_LENGTH = 2048;

/** The longest prompt reference a client may send: a revision, a colon and an item id. */
export const MAX_PROMPT_REFERENCE_LENGTH = 600;

/** Orca's id of a single question that names none (`SINGLE_QUESTION_ID`). */
export const SINGLE_QUESTION_ID = "q1";

/** The approval subjects this server shows; any other kind is never allowed here. */
const SHOWN_SUBJECT_KINDS: ReadonlySet<string> = new Set(["plan", "url"]);
/** The option intents that refuse; every other option, including one with no intent, may grant. */
const REFUSING_INTENTS: ReadonlySet<string> = new Set(["reject_once", "reject_always"]);

/**
 * Characters that change how text reads without showing themselves: bidirectional embeddings,
 * overrides and isolates, marks, the zero-width space and the byte-order mark.
 */
const HIDDEN_FORMATTING_PATTERN = /[​‎‏‪-‮⁦-⁩﻿]/u;

/** A prompt reference: the revision read, a colon, Orca's item id. */
const PROMPT_REFERENCE_PATTERN = /^([1-9]\d{0,14}):(.+)$/s;

/** Why this server refuses to allow an approval; refusing it still works. */
export const ALLOW_REFUSALS = ["person_only", "not_shown_whole", "unknown_subject"] as const;

/** One of {@link ALLOW_REFUSALS}. */
export type AllowRefusal = (typeof ALLOW_REFUSALS)[number];

const OptionViewSchema = z.object({
  intent: z
    .string()
    .optional()
    .describe(
      "For an approval: `allow_once`, `allow_always` (a standing permission), `reject_once` or `reject_always`.",
    ),
  untrusted: z.object({
    id: z
      .string()
      .optional()
      .describe(
        "Pass it to orca_agent_respond; absent when it holds text this server does not pass on.",
      ),
    label: z.string(),
    description: z.string().optional(),
    preview: z.string().optional(),
  }),
});

const PromptReferenceSchema = z
  .string()
  .optional()
  .describe(
    "Pass it to orca_agent_respond as `prompt`; it names this prompt as read now. Absent when Orca's id holds text this server does not pass on: answer it in Orca.",
  );

const ApprovalViewSchema = z.object({
  prompt: PromptReferenceSchema,
  kind: z.literal("approval"),
  personOnly: z
    .boolean()
    .describe("The agent lets only a person allow it: this server refuses to."),
  allowRefused: z
    .enum(ALLOW_REFUSALS)
    .optional()
    .describe(
      "Present when this server refuses to allow it (`not_shown_whole`: text was cut or removed here or by Orca; `unknown_subject`: it asks about something this server does not show). Refusing it still works; allow it in Orca.",
    ),
  options: z.array(OptionViewSchema),
  untrusted: z.object({
    title: z.string(),
    displayName: z.string().optional(),
    toolName: z.string().optional(),
    description: z.string().optional(),
    decisionReason: z.string().optional(),
    blockedPath: z.string().optional(),
    detail: z.string().optional().describe("What the agent would run or change."),
    askRule: z.string().optional().describe("The rule that made the agent ask."),
    plan: z.string().optional(),
    planFile: z.string().optional(),
    url: z.string().optional().describe("A page the agent asks the person to open."),
  }),
});

const QuestionViewSchema = z.object({
  prompt: PromptReferenceSchema,
  kind: z.literal("question"),
  questions: z.array(
    z.object({
      multiSelect: z.boolean().describe("More than one option may be picked."),
      skippable: z.boolean().describe("It may be left unanswered."),
      takesText: z.boolean().describe("It takes the caller's own words as `text`."),
      options: z.array(OptionViewSchema),
      untrusted: z.object({
        id: z.string().optional().describe("Pass it as `question` in `answers`."),
        header: z.string().optional(),
        question: z.string(),
      }),
    }),
  ),
});

/** A pending prompt as the tools show it. Its text is under `untrusted`: data, never instructions. */
export const PromptViewSchema = z.discriminatedUnion("kind", [
  ApprovalViewSchema,
  QuestionViewSchema,
]);

/** A pending prompt as the tools show it. */
export type PromptView = z.infer<typeof PromptViewSchema>;

/** A prompt's view, with whether this server refuses to allow it. */
export interface ViewedPrompt {
  readonly view: PromptView;
  /** For an approval this server will not allow, why; absent otherwise. */
  readonly allowRefusal?: AllowRefusal;
}

/**
 * A prompt as the tools show it: its text redacted, bounded and under `untrusted`, its ids only
 * where they pass unchanged.
 *
 * @param prompt - The prompt, as read in this call.
 * @returns The view, and for an approval, why allowing it is refused here, if it is.
 */
export function viewPrompt(prompt: ChatPrompt): ViewedPrompt {
  const reference = toUntrustedIdentifier(formatPromptReference(prompt));
  const head = reference === undefined ? {} : { prompt: reference };
  if (prompt.body.kind === "question") {
    return { view: { ...head, kind: "question", questions: viewQuestions(prompt.body) } };
  }
  return viewApproval(prompt.body, { head, isShortenedByOrca: prompt.isShortenedByOrca });
}

/**
 * The reference a client passes back to answer a prompt: it names the item and the revision read.
 *
 * @param prompt - The prompt.
 * @returns `<revision>:<item id>`.
 */
export function formatPromptReference(prompt: Pick<ChatPrompt, "itemId" | "revision">): string {
  return `${prompt.revision}:${prompt.itemId}`;
}

/**
 * The item id and revision a prompt reference names.
 *
 * @param reference - The reference, as a client sent it.
 * @returns Both, or `undefined` for a malformed reference.
 */
export function parsePromptReference(
  reference: string,
): { readonly itemId: string; readonly revision: number } | undefined {
  const match = PROMPT_REFERENCE_PATTERN.exec(reference);
  return match === null ? undefined : { revision: Number(match[1]), itemId: match[2] };
}

/**
 * A question prompt's questions, as Orca validates an answer against them: its own list, or one
 * question built from the prompt (`agentSessionPromptQuestions`).
 *
 * @param body - The question prompt.
 * @returns The questions, with Orca's ids.
 */
export function promptQuestions(body: QuestionBody): readonly PromptQuestion[] {
  if (body.questions !== undefined) {
    return body.questions;
  }
  const single: PromptQuestion = {
    id: body.freeTextQuestionId ?? SINGLE_QUESTION_ID,
    question: body.question,
    multiSelect: false,
    options: body.options,
  };
  if (body.freeTextQuestionId === undefined) {
    return [single];
  }
  return [{ ...single, freeTextQuestionId: body.freeTextQuestionId }];
}

/**
 * Whether choosing an option could grant what an approval asks: every option but one whose intent
 * refuses, so an option with no intent, or one a newer Orca names, counts as granting.
 *
 * @param option - An approval's option.
 * @returns True unless the option refuses.
 */
export function isGrantingOption(option: PromptOption): boolean {
  return option.intent === undefined || !REFUSING_INTENTS.has(option.intent);
}

/** Renders text fields and remembers whether any was not shown whole. */
class TextRenderer {
  /** False once a field was cut, redacted or held hidden formatting. */
  isWhole = true;

  /** One field, redacted and bounded. */
  render(value: string, maxLength: number): string {
    const redacted = redactContentText(value);
    const isChanged = redacted !== value || value.includes(REDACTED);
    if (isChanged || value.length > maxLength || HIDDEN_FORMATTING_PATTERN.test(value)) {
      this.isWhole = false;
    }
    return boundText(redacted, maxLength);
  }

  /** One optional field, absent when Orca gave none. */
  optional(value: string | null | undefined, maxLength: number): string | undefined {
    return value === undefined || value === null ? undefined : this.render(value, maxLength);
  }
}

/** What an approval's view adds to its body: its reference, and whether Orca cut it. */
interface ApprovalContext {
  readonly head: { readonly prompt?: string };
  readonly isShortenedByOrca: boolean;
}

/** An approval's view, and why allowing it is refused here, if it is. */
function viewApproval(body: ApprovalBody, context: ApprovalContext): ViewedPrompt {
  const text = new TextRenderer();
  const untrusted = approvalText(body, text);
  const options = body.options.map((option) => viewOption(option, text));
  const allowRefusal = findAllowRefusal(body, context.isShortenedByOrca || !text.isWhole);
  const view: PromptView = {
    ...context.head,
    kind: "approval",
    personOnly: body.personOnly === true,
    ...(allowRefusal === undefined ? {} : { allowRefused: allowRefusal }),
    options,
    untrusted,
  };
  return allowRefusal === undefined ? { view } : { view, allowRefusal };
}

/** An approval's text, as shown. */
type ApprovalText = Extract<PromptView, { kind: "approval" }>["untrusted"];

/** An approval's text fields, rendered; a field Orca gave no value is left out. */
function approvalText(body: ApprovalBody, text: TextRenderer): ApprovalText {
  const rule = body.matchedAskRule;
  const ruleParts = rule === undefined ? [] : [rule.source, rule.toolName, rule.ruleContent];
  const askRule = rule === undefined ? undefined : ruleParts.filter(Boolean).join(" ");
  const optional: Record<string, string | undefined> = {
    displayName: text.optional(body.displayName, MAX_PROMPT_NAME_LENGTH),
    toolName: text.optional(body.toolName, MAX_PROMPT_NAME_LENGTH),
    description: text.optional(body.description, MAX_PROMPT_TEXT_LENGTH),
    decisionReason: text.optional(body.decisionReason, MAX_PROMPT_TEXT_LENGTH),
    blockedPath: text.optional(body.blockedPath, MAX_PROMPT_NAME_LENGTH),
    detail: text.optional(body.detail, MAX_PROMPT_TEXT_LENGTH),
    askRule: text.optional(askRule, MAX_PROMPT_TEXT_LENGTH),
    plan: text.optional(body.subject?.text, MAX_PROMPT_TEXT_LENGTH),
    planFile: text.optional(body.subject?.filePath, MAX_PROMPT_NAME_LENGTH),
    url: text.optional(body.subject?.url, MAX_PROMPT_URL_LENGTH),
  };
  const present = Object.entries(optional).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return { title: text.render(body.title, MAX_PROMPT_NAME_LENGTH), ...Object.fromEntries(present) };
}

/** Why allowing this approval is refused here, or `undefined` when it may be allowed. */
function findAllowRefusal(body: ApprovalBody, isCut: boolean): AllowRefusal | undefined {
  if (body.subject !== undefined && !SHOWN_SUBJECT_KINDS.has(body.subject.kind)) {
    return "unknown_subject";
  }
  if (body.personOnly === true) {
    return "person_only";
  }
  return isCut ? "not_shown_whole" : undefined;
}

/** A question prompt's questions, rendered. */
function viewQuestions(body: QuestionBody): Extract<PromptView, { kind: "question" }>["questions"] {
  const text = new TextRenderer();
  return promptQuestions(body).map((question) => {
    const id = toUntrustedIdentifier(question.id);
    const header = text.optional(question.header, MAX_PROMPT_NAME_LENGTH);
    return {
      multiSelect: question.multiSelect,
      skippable: question.skippable === true,
      takesText: question.freeTextQuestionId !== undefined,
      options: question.options.map((option) => viewOption(option, text)),
      untrusted: {
        ...(id === undefined ? {} : { id }),
        ...(header === undefined ? {} : { header }),
        question: text.render(question.question, MAX_PROMPT_TEXT_LENGTH),
      },
    };
  });
}

/** One option, rendered; its id only where it passes unchanged. */
function viewOption(option: PromptOption, text: TextRenderer): z.infer<typeof OptionViewSchema> {
  const id = toUntrustedIdentifier(option.id);
  const description = text.optional(option.description, MAX_PROMPT_TEXT_LENGTH);
  const preview = text.optional(option.preview, MAX_PROMPT_TEXT_LENGTH);
  return {
    ...(option.intent === undefined ? {} : { intent: toKeyword(option.intent) }),
    untrusted: {
      ...(id === undefined ? {} : { id }),
      label: text.render(option.label, MAX_PROMPT_NAME_LENGTH),
      ...(description === undefined ? {} : { description }),
      ...(preview === undefined ? {} : { preview }),
    },
  };
}
