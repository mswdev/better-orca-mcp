/**
 * How the tools show a chat's pending prompt, and whether an approval may be allowed through this
 * server. Both `orca_agent_read` (which shows it) and `orca_agent_respond` (which answers it) build
 * the view with {@link viewPrompt} from Orca's answer in their own call, so the answer is judged
 * on what this server shows now, never on what a client says it saw.
 *
 * An approval may be allowed only when this server shows every word of it as Orca reported it:
 * nothing cut at a bound (by this server or by Orca), nothing removed by the redactor, no
 * character that hides or reorders text, no option or field left out, no subject of a kind this
 * server does not show or without what it is about, and no two options with the same id. Control
 * characters and the Unicode line and paragraph separators (U+2028, U+2029) are shown as U+FFFD,
 * one for one: visible, so they hide nothing, and an approval that holds one may still be allowed.
 * The long text fields (a description, a reason, what the agent would run, the ask rule, a plan, a
 * question, an option's description and preview) keep their line feeds, so a command or a plan
 * reads as written; a carriage return, even one before a line feed, and either separator are
 * still U+FFFD, and the short fields (a title, a label, a name, a path, a page address, a header)
 * show every control character and separator as U+FFFD. Each field is redacted before it is
 * bounded, so the redactor reads the line feeds either way, and whether an approval may be allowed
 * is decided on the text as Orca reported it, before any of this: keeping a line feed changes only
 * what is shown. Refusing it is possible unless two of its options share an id: Orca acts on an
 * id, so this server answers no prompt, approval or question, whose options repeat one
 * (`chat-answer.ts`).
 */
import { z } from "zod";
import { REDACTED, redactContentText } from "../../../../redaction.js";
import {
  boundMultilineText,
  boundText,
  toKeyword,
  toUntrustedIdentifier,
} from "../../untrusted-text.js";
import { MAX_ANSWERED_QUESTIONS } from "./chat-answers.js";
import type { ApprovalBody, PromptOption, PromptQuestion, QuestionBody } from "./chat-reads.js";
import type { ChatPrompt } from "./pending-prompts.js";

/** The longest short field shown (a title, a label, a tool name, a path), in characters. */
export const MAX_PROMPT_NAME_LENGTH = 512;
/** The longest long field shown (a command, a question, a plan), in characters. */
export const MAX_PROMPT_TEXT_LENGTH = 4000;
/** The longest text shown for one option (its description or preview), in characters. */
export const MAX_OPTION_TEXT_LENGTH = 1000;
/** The longest page address shown, in characters. */
export const MAX_PROMPT_URL_LENGTH = 2048;
/** The most options shown for one approval or question. */
export const MAX_PROMPT_OPTIONS_SHOWN = 16;

/** The longest prompt reference a client may send: a revision, a colon and an item id. */
export const MAX_PROMPT_REFERENCE_LENGTH = 600;

/**
 * The longest Orca item id a prompt reference shows, in characters. At the pinned commit a Claude
 * prompt's id is `orca:claude-prompt%3A<session id>%3A<request id>`, 96 characters with two UUIDs
 * (`claudePromptIdentity`, `src/main/claude/structured/journal/claude-structured-prompt-items.ts:37-46`).
 * A Codex prompt's is `orca:codex-prompt%3A<thread id>%3A<prompt key>`, and `%3A<question id>`
 * for a question (`codexPromptIdentity`,
 * `src/main/codex/structured/prompts/codex-structured-prompt-items.ts:228-240`): about 90
 * characters with a UUID thread and a tool-call id, before its question id. 192 admits both, with
 * a question id of up to about 100 characters. An ACP prompt's id, with a UUID session and
 * generation, `goose` as its agent and `session/request_permission:0` as its request key, is 139
 * characters (see `LEGACY_PROMPT_ITEM_ID_PATTERN`); a pi prompt's, with a UUID dialog id, 136. That
 * leaves about 50 characters for a longer agent name, method, JSON-RPC id or relayed generation
 * (`relay:<id>`, 10 more than a UUID of its own). A longer id is left out, and its prompt is
 * answered only in Orca: a Codex part near Orca's own 256-byte cut, an id built from longer parts,
 * or one Orca shortened (`%FF`, refused by the pattern too).
 */
export const MAX_PROMPT_ITEM_ID_LENGTH = 192;

/** What a prompt shows instead of its reference when this server does not pass on Orca's id. */
export const PROMPT_REFERENCE_LEFT_OUT =
  "This server does not pass on Orca's id for this prompt, so it cannot be answered here: answer it in Orca.";

/** Orca's id of a single question that names none (`SINGLE_QUESTION_ID`). */
export const SINGLE_QUESTION_ID = "q1";

/** The approval subjects this server shows; any other kind is never allowed here. */
const SHOWN_SUBJECT_KINDS: ReadonlySet<string> = new Set(["plan", "url"]);
/** The option intents that refuse; every other option, including one with no intent, may grant. */
const REFUSING_INTENTS: ReadonlySet<string> = new Set(["reject_once", "reject_always"]);

/*
 * The fields of an approval as Orca writes them at the pinned commit (`AgentJournalApprovalItem`
 * and `AgentJournalPromptOption` in `src/shared/agent-session/journal/agent-session-journal-types.ts`,
 * the ask rule and subjects in `agent-session-journal-approval-subject.ts`). A field outside these
 * is one a newer Orca added and this server does not show. The fields known but not shown are
 * typed in `chat-reads.ts` as what they are, never text: `personOnly` and `declineFeedback` are
 * flags, `completedAt` a time, `resolution` the prompt's state.
 */
const APPROVAL_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "title",
  "displayName",
  "toolName",
  "description",
  "decisionReason",
  "blockedPath",
  "matchedAskRule",
  "subject",
  "personOnly",
  "declineFeedback",
  "detail",
  "options",
  "resolution",
]);
const ASK_RULE_FIELDS: ReadonlySet<string> = new Set(["source", "toolName", "ruleContent"]);
const SUBJECT_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "text",
  "filePath",
  "url",
  "completedAt",
]);
const OPTION_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "label",
  "description",
  "preview",
  "intent",
]);

/**
 * Characters that change how text reads without showing themselves: Unicode format characters
 * (bidirectional controls, zero-width characters, tags) and default-ignorable code points
 * (variation selectors, fillers, the soft hyphen).
 */
const HIDDEN_CHARACTER_PATTERN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
/** Allowed among the hidden characters: it only asks for an emoji to be drawn in colour. */
const EMOJI_PRESENTATION_SELECTOR = String.fromCodePoint(0xfe0f);

/** A prompt reference: the revision read, a colon, Orca's item id. */
const PROMPT_REFERENCE_PATTERN = /^([1-9]\d{0,14}):(.+)$/s;

/**
 * Orca's item id for a prompt, as `agentJournalItemKey` writes it at the pinned commit
 * (`src/shared/agent-session/journal/agent-session-journal-item-key.ts:93-118`): one of its four
 * provider words, then parts joined by `:`, each passed through `encodeURIComponent` (`encodePart`,
 * `:76-84`), so a prompt's own parts are joined by an escaped colon, `%3A`. Only letters, digits,
 * `_`, `.`, `~`, `-`, `:` and `%3A` are shown: every other escape could spell text (`%20` is a
 * space, `%23` a `#`, `%FF` Orca's tag for a shortened part), and so could the other marks
 * `encodeURIComponent` leaves (`!*'()`). What an id can still spell is words joined by `_`, `-`,
 * `.` or `~`, within {@link MAX_PROMPT_ITEM_ID_LENGTH}. The `legacy` provider word has two more
 * tokens: see {@link LEGACY_PROMPT_ITEM_ID_PATTERN}.
 */
const PROMPT_ITEM_ID_PATTERN = /^(?:orca|claude|codex)(?::(?:[A-Za-z0-9_.~-]|%3A)+)+$/;

/**
 * The same shape under the `legacy` provider word, which also admits `%252F` and `%253A`, each as
 * a whole token. An ACP or pi prompt's id is a `legacy` id whose record is
 * `request:g:<generation>:<request key>`, its two parts already escaped once
 * (`createLegacyProviderTimelineIdentityScheme` and `providerTimelineKeyPart`,
 * `src/main/native-chat/agent-session-timeline/provider-timeline-identity.ts:44-55,96-103`), and
 * `encodePart` escapes them again. An ACP request's key is `<method>:<JSON-RPC id>`
 * (`src/main/acp/requests/acp-timeline-requests.ts:157`), such as `session/request_permission:0`,
 * so its `/` and `:` reach the id as `%252F` and `%253A`; a relayed session's generation,
 * `relay:<id>`, does too. Those two decode only to `/` and `:`, so they spell no more than the
 * other marks. Every other double escape stays refused: `%2522`, the quote of a JSON-RPC id that is
 * a string, `%2520`, a space, and `%23`, the `#` of a reopened request or a digest.
 */
const LEGACY_PROMPT_ITEM_ID_PATTERN = /^legacy(?::(?:[A-Za-z0-9_.~-]|%3A|%252F|%253A)+)+$/;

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
        "Pass it to orca_agent_respond; absent when it holds text this server does not pass on, or when another option of the same approval or question has the same id (answer that prompt in Orca).",
      ),
    label: z.string(),
    description: z.string().optional(),
    preview: z.string().optional(),
  }),
});

const OptionsNotShownSchema = z
  .number()
  .int()
  .optional()
  .describe(`More options than the ${MAX_PROMPT_OPTIONS_SHOWN} shown: see them in Orca.`);

const PromptReferenceSchema = z
  .string()
  .optional()
  .describe(
    "Pass it to orca_agent_respond as `prompt`; it names this prompt as read now. Absent when this server does not pass on Orca's id for the prompt: then `answerInOrca` says so.",
  );

const AnswerInOrcaSchema = z
  .string()
  .optional()
  .describe(
    "Present instead of `prompt` when this server does not pass on Orca's id for the prompt: it cannot be answered here, only in Orca.",
  );

const ApprovalViewSchema = z.object({
  prompt: PromptReferenceSchema,
  answerInOrca: AnswerInOrcaSchema,
  kind: z.literal("approval"),
  personOnly: z
    .boolean()
    .describe("The agent lets only a person allow it: this server refuses to."),
  allowRefused: z
    .enum(ALLOW_REFUSALS)
    .optional()
    .describe(
      "Present when this server refuses to allow it (`not_shown_whole`: text, an option or a field was cut, removed, hidden or missing, here or by Orca, or two options share an id; `unknown_subject`: it asks about something this server does not show). Refusing it still works, unless two options share an id; allow it in Orca.",
    ),
  options: z.array(OptionViewSchema),
  optionsNotShown: OptionsNotShownSchema,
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
  answerInOrca: AnswerInOrcaSchema,
  kind: z.literal("question"),
  questions: z.array(
    z.object({
      multiSelect: z.boolean().describe("More than one option may be picked."),
      skippable: z.boolean().describe("It may be left unanswered."),
      takesText: z.boolean().describe("It takes the caller's own words as `text`."),
      options: z.array(OptionViewSchema),
      optionsNotShown: OptionsNotShownSchema,
      untrusted: z.object({
        id: z.string().optional().describe("Pass it as `question` in `answers`."),
        header: z.string().optional(),
        question: z.string(),
      }),
    }),
  ),
  questionsNotShown: z
    .number()
    .int()
    .optional()
    .describe(
      `More questions than the ${MAX_ANSWERED_QUESTIONS} this server answers: answer it in Orca.`,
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

type ApprovalView = z.infer<typeof ApprovalViewSchema>;
type QuestionView = z.infer<typeof QuestionViewSchema>;
type OptionView = z.infer<typeof OptionViewSchema>;

/**
 * A prompt as the tools show it: its text redacted, bounded and under `untrusted`, its ids only
 * where they pass unchanged, and its reference only in Orca's shape ({@link toShownPromptReference}).
 *
 * @param prompt - The prompt, as read in this call.
 * @returns The view, and for an approval, why allowing it is refused here, if it is.
 */
export function viewPrompt(prompt: ChatPrompt): ViewedPrompt {
  const reference = toShownPromptReference(prompt);
  const head =
    reference === undefined ? { answerInOrca: PROMPT_REFERENCE_LEFT_OUT } : { prompt: reference };
  if (prompt.body.kind === "question") {
    return { view: { ...head, kind: "question", ...viewQuestions(prompt.body) } };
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
 * Whether Orca's item id for a prompt may be shown outside `untrusted`, in a prompt reference.
 *
 * @param itemId - Orca's item id, from its answer.
 * @returns True when it has {@link PROMPT_ITEM_ID_PATTERN}'s or
 *   {@link LEGACY_PROMPT_ITEM_ID_PATTERN}'s shape and at most {@link MAX_PROMPT_ITEM_ID_LENGTH}
 *   characters.
 */
export function isShownPromptItemId(itemId: string): boolean {
  if (itemId.length > MAX_PROMPT_ITEM_ID_LENGTH) {
    return false;
  }
  return PROMPT_ITEM_ID_PATTERN.test(itemId) || LEGACY_PROMPT_ITEM_ID_PATTERN.test(itemId);
}

/**
 * The reference a tool shows for a prompt: only when Orca's item id has the shape Orca gives a
 * prompt's, and holds nothing to redact.
 *
 * @param prompt - The prompt.
 * @returns `<revision>:<item id>`, or `undefined` when this server does not pass the id on.
 */
export function toShownPromptReference(
  prompt: Pick<ChatPrompt, "itemId" | "revision">,
): string | undefined {
  if (!isShownPromptItemId(prompt.itemId)) {
    return undefined;
  }
  return toUntrustedIdentifier(formatPromptReference(prompt));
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
  return [
    { ...single, freeTextQuestionId: body.freeTextQuestionId, freeTextInput: body.freeTextInput },
  ];
}

/**
 * Whether two of the options share an id. Orca finds the option an answer names by its id, so it
 * could act on another option than the one this server checked or showed.
 *
 * @param options - An approval's or a question's options, as Orca reported them.
 * @returns True when an id appears more than once.
 */
export function hasRepeatedOptionIds(options: readonly PromptOption[]): boolean {
  return repeatedOptionIds(options).size > 0;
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

/** How a field's text is bounded once redacted: on one line, or keeping its line feeds. */
type Bound = (redacted: string, maxLength: number) => string;

/** Renders text fields and remembers whether anything was not shown whole. */
class TextRenderer {
  /** False once a field was cut, redacted or held a hidden character, or an option was left out. */
  isWhole = true;

  /** One short field, redacted and bounded, every control character and separator as U+FFFD. */
  render(value: string, maxLength: number): string {
    return this.renderWith(value, maxLength, boundText);
  }

  /** One optional short field, absent when Orca gave none. */
  optional(value: string | null | undefined, maxLength: number): string | undefined {
    return value === undefined || value === null ? undefined : this.render(value, maxLength);
  }

  /** One long field, redacted and bounded, its line feeds kept. */
  renderLines(value: string, maxLength: number): string {
    return this.renderWith(value, maxLength, boundMultilineText);
  }

  /** One optional long field, absent when Orca gave none. */
  optionalLines(value: string | null | undefined, maxLength: number): string | undefined {
    return value === undefined || value === null ? undefined : this.renderLines(value, maxLength);
  }

  /**
   * One field. Whether it is shown whole is judged on the text as Orca reported it and as the
   * redactor left it, never on how it is bounded, so both bounds give the same answer.
   */
  private renderWith(value: string, maxLength: number, bound: Bound): string {
    const redacted = redactContentText(value);
    const isRedacted = redacted !== value || value.includes(REDACTED);
    if (isRedacted || redacted.length > maxLength || hasHiddenCharacter(value)) {
      this.isWhole = false;
    }
    return bound(redacted, maxLength);
  }
}

/** Whether text holds a character that hides or reorders text. */
function hasHiddenCharacter(value: string): boolean {
  return HIDDEN_CHARACTER_PATTERN.test(value.replaceAll(EMOJI_PRESENTATION_SELECTOR, ""));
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
  const options = viewOptions(body.options, text);
  const isWhole =
    text.isWhole &&
    !context.isShortenedByOrca &&
    !hasUnshownField(body) &&
    hasSubjectContent(body.subject);
  const allowRefusal = findAllowRefusal(body, isWhole);
  const view: ApprovalView = {
    ...context.head,
    kind: "approval",
    personOnly: body.personOnly === true,
    ...(allowRefusal === undefined ? {} : { allowRefused: allowRefusal }),
    ...options,
    untrusted,
  };
  return allowRefusal === undefined ? { view } : { view, allowRefusal };
}

/** An approval's text fields, rendered; a field Orca gave no value is left out. */
function approvalText(body: ApprovalBody, text: TextRenderer): ApprovalView["untrusted"] {
  const rule = body.matchedAskRule;
  const ruleParts = rule === undefined ? [] : [rule.source, rule.toolName, rule.ruleContent];
  const askRule = rule === undefined ? undefined : ruleParts.filter(Boolean).join(" ");
  const optional: Record<string, string | undefined> = {
    displayName: text.optional(body.displayName, MAX_PROMPT_NAME_LENGTH),
    toolName: text.optional(body.toolName, MAX_PROMPT_NAME_LENGTH),
    description: text.optionalLines(body.description, MAX_PROMPT_TEXT_LENGTH),
    decisionReason: text.optionalLines(body.decisionReason, MAX_PROMPT_TEXT_LENGTH),
    blockedPath: text.optional(body.blockedPath, MAX_PROMPT_NAME_LENGTH),
    detail: text.optionalLines(body.detail, MAX_PROMPT_TEXT_LENGTH),
    askRule: text.optionalLines(askRule, MAX_PROMPT_TEXT_LENGTH),
    plan: text.optionalLines(body.subject?.text, MAX_PROMPT_TEXT_LENGTH),
    planFile: text.optional(body.subject?.filePath, MAX_PROMPT_NAME_LENGTH),
    url: text.optional(body.subject?.url, MAX_PROMPT_URL_LENGTH),
  };
  const present = Object.entries(optional).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  return { title: text.render(body.title, MAX_PROMPT_NAME_LENGTH), ...Object.fromEntries(present) };
}

/** Whether Orca sent a field this server does not show, in the approval or any part of it. */
function hasUnshownField(body: ApprovalBody): boolean {
  const parts: [object | undefined, ReadonlySet<string>][] = [
    [body, APPROVAL_FIELDS],
    [body.matchedAskRule, ASK_RULE_FIELDS],
    [body.subject, SUBJECT_FIELDS],
    ...body.options.map((option): [object, ReadonlySet<string>] => [option, OPTION_FIELDS]),
  ];
  return parts.some(
    ([part, fields]) => part !== undefined && Object.keys(part).some((key) => !fields.has(key)),
  );
}

/**
 * Whether a subject holds what it is about: a plan its text, a page its address. Orca's types
 * require both (`agent-session-journal-approval-subject.ts:8-20`), but the journal is read open,
 * and a plan shown only by its file path is not shown whole. A subject of a kind this server does
 * not show is refused before this is asked.
 */
function hasSubjectContent(subject: ApprovalBody["subject"]): boolean {
  if (subject === undefined) {
    return true;
  }
  const content = subject.kind === "plan" ? subject.text : subject.url;
  return content !== undefined && content.trim().length > 0;
}

/** Why allowing this approval is refused here, or `undefined` when it may be allowed. */
function findAllowRefusal(body: ApprovalBody, isWhole: boolean): AllowRefusal | undefined {
  if (body.subject !== undefined && !SHOWN_SUBJECT_KINDS.has(body.subject.kind)) {
    return "unknown_subject";
  }
  if (body.personOnly === true) {
    return "person_only";
  }
  return isWhole ? undefined : "not_shown_whole";
}

/** A question prompt's questions, rendered: as many as this server answers. */
function viewQuestions(body: QuestionBody): Pick<QuestionView, "questions" | "questionsNotShown"> {
  const text = new TextRenderer();
  const questions = promptQuestions(body);
  const shown = questions.slice(0, MAX_ANSWERED_QUESTIONS).map((question) => {
    const id = toUntrustedIdentifier(question.id);
    const header = text.optional(question.header, MAX_PROMPT_NAME_LENGTH);
    return {
      multiSelect: question.multiSelect,
      skippable: question.skippable === true,
      takesText: question.freeTextQuestionId !== undefined,
      ...viewOptions(question.options, text),
      untrusted: {
        ...(id === undefined ? {} : { id }),
        ...(header === undefined ? {} : { header }),
        question: text.renderLines(question.question, MAX_PROMPT_TEXT_LENGTH),
      },
    };
  });
  const notShown = questions.length - shown.length;
  return notShown > 0 ? { questions: shown, questionsNotShown: notShown } : { questions: shown };
}

/**
 * The options shown, and how many were left out. Leaving any out, or two options sharing an id,
 * means not shown whole; a shared id is not shown on either option.
 */
function viewOptions(
  options: readonly PromptOption[],
  text: TextRenderer,
): { options: OptionView[]; optionsNotShown?: number } {
  const repeatedIds = repeatedOptionIds(options);
  if (repeatedIds.size > 0) {
    text.isWhole = false;
  }
  const shown = options
    .slice(0, MAX_PROMPT_OPTIONS_SHOWN)
    .map((option) => viewOption(option, text, repeatedIds));
  const notShown = options.length - shown.length;
  if (notShown === 0) {
    return { options: shown };
  }
  text.isWhole = false;
  return { options: shown, optionsNotShown: notShown };
}

/** The ids that two or more of the options share. */
function repeatedOptionIds(options: readonly PromptOption[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const option of options) {
    if (seen.has(option.id)) {
      repeated.add(option.id);
    }
    seen.add(option.id);
  }
  return repeated;
}

/** One option, rendered; its id only where it passes unchanged and no other option has it. */
function viewOption(
  option: PromptOption,
  text: TextRenderer,
  repeatedIds: ReadonlySet<string>,
): OptionView {
  const id = repeatedIds.has(option.id) ? undefined : toUntrustedIdentifier(option.id);
  const description = text.optionalLines(option.description, MAX_OPTION_TEXT_LENGTH);
  const preview = text.optionalLines(option.preview, MAX_OPTION_TEXT_LENGTH);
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
