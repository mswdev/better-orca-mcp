/**
 * Reading a chat's pending prompts through Orca's runtime methods: `agentSession.history` names
 * the prompts the chat's live agent waits on, and `agentSession.item` reads one whole. Both are
 * `read`. The schemas name only what the tools read; Orca's own types are cited for each.
 *
 * Orca reference (pinned commit):
 * - `src/main/runtime/rpc/methods/structured-sessions/history/` (`agentSession.history`,
 *   `agentSession.item`), `src/shared/rpc-contract/structured-agent-session/structured-agent-session-params.ts`;
 * - `src/shared/agent-session/agent-session-wire.ts` (`AgentSessionHistoryResult`) and
 *   `src/shared/agent-session/requests/agent-session-current-work-wire.ts` (`actionablePromptIds`);
 * - `src/shared/agent-session/journal/agent-session-journal-types.ts` (`AgentJournalRenderItem`,
 *   `AgentJournalApprovalItem`, `AgentJournalQuestionItem`, `AgentJournalQuestion`).
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { RuntimeOperation } from "../runtime-operation.js";

/** The longest id Orca accepts for a session or an item (`Identifier`'s default bound). */
export const MAX_CHAT_IDENTIFIER_LENGTH = 512;

/** A session or item id, as Orca's `Identifier` accepts it. */
const ChatIdentifierSchema = z.string().min(1).max(MAX_CHAT_IDENTIFIER_LENGTH);

const HistoryParamsSchema = z.strictObject({
  sessionId: ChatIdentifierSchema,
  /** The newest entries: the page carries the chat's current work either way. */
  direction: z.literal("tail"),
  /** One entry: only the page's current-work fields are read. */
  limit: z.literal(1),
});

/** `agentSession.history`'s parameters, as this server sends them. */
export type ChatHistoryParams = z.infer<typeof HistoryParamsSchema>;

const HistoryAnswerSchema = z.object({
  page: z.object({
    /** The chat's ownership checkpoint, which an answer's envelope names; absent on older hosts. */
    fence: z.number().int().positive().optional(),
    /** The pending approvals and questions of the chat's live agent; absent on older hosts. */
    actionablePromptIds: z.array(z.string()).optional(),
  }),
});

/** The part of `agentSession.history`'s answer the tools read. */
export type ChatHistoryAnswer = z.infer<typeof HistoryAnswerSchema>;

/** `rpc:agentSession.history`, read for the chat's pending prompts and its checkpoint. */
export const CHAT_HISTORY_OPERATION: RuntimeOperation<ChatHistoryParams, ChatHistoryAnswer> = {
  address: parseOperationAddress("rpc:agentSession.history"),
  params: HistoryParamsSchema,
  answer: HistoryAnswerSchema,
};

const ItemParamsSchema = z.strictObject({
  sessionId: ChatIdentifierSchema,
  itemId: ChatIdentifierSchema,
});

/** `agentSession.item`'s parameters. */
export type ChatItemParams = z.infer<typeof ItemParamsSchema>;

/** One option of a prompt. `intent` is open: a newer Orca may add one. */
/*
 * An approval's objects are read loose: a field this server does not know is kept, so the prompt
 * view can tell that it is not shown whole (`prompt-view.ts`).
 */
const PromptOptionSchema = z.looseObject({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  preview: z.string().optional(),
  intent: z.string().optional(),
});

/** One option of a prompt, as Orca reports it. */
export type PromptOption = z.infer<typeof PromptOptionSchema>;

/** Only whether a prompt is still open is read from its resolution. */
const ResolutionSchema = z.object({ state: z.string() });

/** How a question takes typed text, as far as the tools read it. */
const FreeTextInputSchema = z.object({ allowEmpty: z.boolean().optional() });

const ApprovalBodySchema = z.looseObject({
  kind: z.literal("approval"),
  title: z.string(),
  displayName: z.string().optional(),
  toolName: z.string().optional(),
  description: z.string().optional(),
  decisionReason: z.string().optional(),
  blockedPath: z.string().optional(),
  matchedAskRule: z
    .looseObject({ source: z.string(), toolName: z.string(), ruleContent: z.string().optional() })
    .optional(),
  /** Open: `plan`, `url`, or a kind a newer Orca wrote, whose other fields are not read. */
  subject: z
    .looseObject({
      kind: z.string(),
      text: z.string().optional(),
      filePath: z.string().optional(),
      url: z.string().optional(),
      /** When a page's work was reported finished; a time, never text. */
      completedAt: z.number().optional(),
    })
    .optional(),
  personOnly: z.literal(true).optional(),
  /** Whether declining also carries the person's words; a flag, never text. */
  declineFeedback: z.literal(true).optional(),
  detail: z.string().nullable(),
  options: z.array(PromptOptionSchema),
  resolution: ResolutionSchema,
});

/** An approval prompt, as Orca reports it. */
export type ApprovalBody = z.infer<typeof ApprovalBodySchema>;

const QuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  header: z.string().optional(),
  multiSelect: z.boolean(),
  options: z.array(PromptOptionSchema),
  freeTextQuestionId: z.string().optional(),
  freeTextInput: FreeTextInputSchema.optional(),
  skippable: z.literal(true).optional(),
});

/** One question of a question prompt. */
export type PromptQuestion = z.infer<typeof QuestionSchema>;

const QuestionBodySchema = z.object({
  kind: z.literal("question"),
  question: z.string(),
  options: z.array(PromptOptionSchema),
  questions: z.array(QuestionSchema).optional(),
  freeTextQuestionId: z.string().optional(),
  freeTextInput: FreeTextInputSchema.optional(),
  resolution: ResolutionSchema,
});

/** A question prompt, as Orca reports it. */
export type QuestionBody = z.infer<typeof QuestionBodySchema>;

/** Any other journal entry: its kind is read only to tell it is not a prompt. */
const OtherBodySchema = z.object({
  kind: z.string().refine((kind) => kind !== "approval" && kind !== "question"),
});

const ItemAnswerSchema = z.object({
  item: z
    .object({
      itemId: z.string(),
      revision: z.number().int().positive(),
      /** Set when Orca cut text in the item to fit its reply. */
      shortened: z.literal(true).optional(),
      body: z.union([ApprovalBodySchema, QuestionBodySchema, OtherBodySchema]),
    })
    .nullable(),
});

/** The part of `agentSession.item`'s answer the tools read: null for an item Orca cannot send. */
export type ChatItemAnswer = z.infer<typeof ItemAnswerSchema>;

/** `rpc:agentSession.item`, read for one prompt whole. */
export const CHAT_ITEM_OPERATION: RuntimeOperation<ChatItemParams, ChatItemAnswer> = {
  address: parseOperationAddress("rpc:agentSession.item"),
  params: ItemParamsSchema,
  answer: ItemAnswerSchema,
};
