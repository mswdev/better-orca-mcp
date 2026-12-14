/**
 * Answering a chat's pending prompt through Orca's runtime methods:
 * `agentSession.respondToApproval` (`exec`) and `agentSession.respondToQuestion` (`message` for
 * the plain answers built here). The parameter schemas are strict and narrower than Orca's: an
 * approval never carries decline words (`feedback`), and a question is answered only with offered
 * option ids and text, never with files (`attachments`) or the older packed `optionId` form.
 *
 * Every answer carries Orca's mutation envelope, built as Orca's own client builds it: a fresh
 * operation id and the payload fingerprint from Orca's vendored code, so the host's check of the
 * fingerprint against the request passes.
 *
 * Orca reference (pinned commit):
 * - `src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-prompt-response.ts`;
 * - `src/shared/rpc-contract/structured-agent-session/structured-agent-session-core-params.ts`
 *   (`RespondParams`), `structured-agent-session-question-params.ts` (`RespondToQuestionParams`),
 *   `structured-agent-session-mutation-envelope.ts` (`MutationEnvelope`);
 * - `src/main/native-chat/agent-session-wire/operations/structured-agent-session-prompt-plan.ts`
 *   (the fingerprinted method and fields);
 * - `src/shared/agent-session/agent-session-wire.ts` (`AgentSessionMutationResult`).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createStructuredAgentSessionOperationId,
  structuredAgentSessionPayloadFingerprint,
} from "../../../../backend/native/orca-client.js";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { RuntimeOperation } from "../runtime-operation.js";
import { MAX_CHAT_IDENTIFIER_LENGTH } from "./chat-reads.js";

/** The longest option or question id Orca accepts in an answer. */
export const MAX_ANSWER_IDENTIFIER_LENGTH = 1024;
/** The most questions one answer covers (`MAX_QUESTION_ANSWER_QUESTIONS`). */
export const MAX_ANSWERED_QUESTIONS = 4;
/** The most options one question's answer picks. */
export const MAX_PICKED_OPTIONS = 64;
/** The longest typed answer Orca accepts for one question, in characters. */
export const MAX_ORCA_ANSWER_TEXT_LENGTH = 65_536;

/** Orca's operation id: milliseconds since the epoch, a dash, 32 lowercase hex characters. */
const OPERATION_ID_PATTERN = /^\d{13}-[0-9a-f]{32}$/;
/** A SHA-256 digest in lowercase hex. */
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

const AnswerIdentifierSchema = z.string().min(1).max(MAX_ANSWER_IDENTIFIER_LENGTH);

const EnvelopeSchema = z.strictObject({
  sessionId: z.string().min(1).max(MAX_CHAT_IDENTIFIER_LENGTH),
  clientOperationId: z.string().regex(OPERATION_ID_PATTERN),
  expectedRuntimeFence: z.number().int().positive().nullable(),
  payloadFingerprint: z.string().regex(FINGERPRINT_PATTERN),
});

/** The envelope every chat answer carries. */
export type MutationEnvelope = z.infer<typeof EnvelopeSchema>;

const ApprovalParamsSchema = z.strictObject({
  envelope: EnvelopeSchema,
  itemId: z.string().min(1).max(MAX_CHAT_IDENTIFIER_LENGTH),
  expectedRevision: z.number().int().positive(),
  optionId: AnswerIdentifierSchema,
});

/** `agentSession.respondToApproval`'s parameters, as this server sends them. */
export type ApprovalParams = z.infer<typeof ApprovalParamsSchema>;

const QuestionAnswerSchema = z.strictObject({
  questionId: AnswerIdentifierSchema,
  optionIds: z.array(AnswerIdentifierSchema).max(MAX_PICKED_OPTIONS),
  other: z.string().max(MAX_ORCA_ANSWER_TEXT_LENGTH).optional(),
});

/** One question's answer: offered option ids, and the caller's text where the question takes it. */
export type QuestionAnswer = z.infer<typeof QuestionAnswerSchema>;

const QuestionParamsSchema = z.strictObject({
  envelope: EnvelopeSchema,
  itemId: z.string().min(1).max(MAX_CHAT_IDENTIFIER_LENGTH),
  expectedRevision: z.number().int().positive(),
  answers: z.array(QuestionAnswerSchema).min(1).max(MAX_ANSWERED_QUESTIONS),
});

/** `agentSession.respondToQuestion`'s parameters, as this server sends them. */
export type QuestionParams = z.infer<typeof QuestionParamsSchema>;

/**
 * Orca's answer to a chat mutation. A refusal is a successful call whose result says `ok: false`;
 * only the code, the reason in its details and whether an accepted answer replayed are read.
 */
const MutationAnswerSchema = z.union([
  z.object({ ok: z.literal(true), replayed: z.boolean() }),
  z.object({
    ok: z.literal(false),
    refusal: z.object({
      code: z.string(),
      details: z.object({ reason: z.string().optional() }).optional(),
    }),
  }),
]);

/** Orca's answer to a chat answer: accepted, or refused with its code and reason. */
export type MutationAnswer = z.infer<typeof MutationAnswerSchema>;

/** `rpc:agentSession.respondToApproval`: picks one option of a pending approval. */
export const RESPOND_TO_APPROVAL_OPERATION: RuntimeOperation<ApprovalParams, MutationAnswer> = {
  address: parseOperationAddress("rpc:agentSession.respondToApproval"),
  params: ApprovalParamsSchema,
  answer: MutationAnswerSchema,
};

/** `rpc:agentSession.respondToQuestion`: answers a pending question. */
export const RESPOND_TO_QUESTION_OPERATION: RuntimeOperation<QuestionParams, MutationAnswer> = {
  address: parseOperationAddress("rpc:agentSession.respondToQuestion"),
  params: QuestionParamsSchema,
  answer: MutationAnswerSchema,
};

/** The prompt an answer is for, every id from Orca's answers to this call's reads. */
export interface AnsweredPrompt {
  readonly sessionId: string;
  readonly itemId: string;
  /** The revision read; Orca refuses the answer when the prompt has moved since. */
  readonly revision: number;
  /** The chat's checkpoint read with it, or null when Orca gave none. */
  readonly fence: number | null;
}

/**
 * A new operation id in Orca's form, from Orca's own function: every answer gets a fresh one, so
 * Orca never replays an earlier answer for it.
 *
 * @returns The id.
 */
export function newOperationId(): string {
  return createStructuredAgentSessionOperationId(randomUUID);
}

/**
 * The parameters of an approval's answer, with their envelope.
 *
 * @param prompt - The prompt, as read in this call.
 * @param optionId - The option's id, as Orca reported it.
 * @param operationId - The operation id; a fresh one by default.
 * @returns The parameters.
 */
export function buildApprovalParams(
  prompt: AnsweredPrompt,
  optionId: string,
  operationId: string = newOperationId(),
): ApprovalParams {
  const fields = { itemId: prompt.itemId, expectedRevision: prompt.revision, optionId };
  return { envelope: envelopeFor("approval", { prompt, fields, operationId }), ...fields };
}

/**
 * The parameters of a question's answers, with their envelope.
 *
 * @param prompt - The prompt, as read in this call.
 * @param answers - One answer per question, with Orca's ids and the caller's text.
 * @param operationId - The operation id; a fresh one by default.
 * @returns The parameters.
 */
export function buildQuestionParams(
  prompt: AnsweredPrompt,
  answers: readonly QuestionAnswer[],
  operationId: string = newOperationId(),
): QuestionParams {
  const fields = {
    itemId: prompt.itemId,
    expectedRevision: prompt.revision,
    answers: answers.map(copyAnswer),
  };
  return { envelope: envelopeFor("question", { prompt, fields, operationId }), ...fields };
}

/** What an envelope is built from. */
interface EnvelopeInput {
  readonly prompt: AnsweredPrompt;
  /** The fields Orca fingerprints, exactly as they are sent. */
  readonly fields: Readonly<Record<string, unknown>>;
  readonly operationId: string;
}

/**
 * The envelope of one answer. Orca fingerprints the method name `agentSession.respondTo:<kind>`,
 * not the RPC method's name (`promptPlan`).
 */
function envelopeFor(kind: "approval" | "question", input: EnvelopeInput): MutationEnvelope {
  const { prompt, fields, operationId } = input;
  const payloadFingerprint = structuredAgentSessionPayloadFingerprint({
    method: `agentSession.respondTo:${kind}`,
    sessionId: prompt.sessionId,
    fields: { ...fields },
  });
  return {
    sessionId: prompt.sessionId,
    clientOperationId: operationId,
    expectedRuntimeFence: prompt.fence,
    payloadFingerprint,
  };
}

/** One answer with only the fields Orca takes, and `other` only when there is text. */
function copyAnswer(answer: QuestionAnswer): QuestionAnswer {
  const copy = { questionId: answer.questionId, optionIds: [...answer.optionIds] };
  return answer.other === undefined ? copy : { ...copy, other: answer.other };
}
