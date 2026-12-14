/**
 * TEST SUPPORT ONLY: a chat's pending prompts as Orca's runtime methods answer them, shaped from
 * the harness server's answers at the pinned commit (`agentSession.history`, `agentSession.item`)
 * with every id replaced, and a gate answer that serves them.
 */
import type { PolicyCall, PolicyExecution } from "../../policy/gate.js";
import { CHAT_SESSION_ID } from "./agent-fakes.js";
import { failed, type GateAnswer, succeeded } from "./gate-fakes.js";

/** The chat's checkpoint, as the harness server reports it for a fresh chat. */
export const CHAT_FENCE = 1;
/** The id of the fake approval's journal item, in Orca's form. */
export const APPROVAL_ITEM_ID = "orca:claude-prompt%3Asession-1%3Aapproval-1";
/** The id of the fake question's journal item, in Orca's form. */
export const QUESTION_ITEM_ID = "orca:claude-prompt%3Asession-1%3Aquestion-1";
/** The reference orca_agent_read shows for the fake approval at revision 1. */
export const APPROVAL_REFERENCE = `1:${APPROVAL_ITEM_ID}`;
/** The reference orca_agent_read shows for the fake question at revision 1. */
export const QUESTION_REFERENCE = `1:${QUESTION_ITEM_ID}`;

/** A pending prompt's resolution, as Orca writes it. */
const PENDING_RESOLUTION = {
  state: "pending",
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null,
};

/**
 * An approval's body as Orca reports the stub's `Bash` request.
 *
 * @param overrides - Fields to change or add.
 * @returns The body.
 */
export function approvalBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "approval",
    title: "Allow Bash?",
    toolName: "Bash",
    declineFeedback: true,
    detail: '{\n  "command": "touch stub-agent-file"\n}',
    options: [
      { id: "allow", label: "Allow", intent: "allow_once" },
      { id: "allowForSession", label: "Allow for this session", intent: "allow_always" },
      { id: "deny", label: "Deny", intent: "reject_once" },
    ],
    resolution: PENDING_RESOLUTION,
    ...overrides,
  };
}

/** The options of the stub's question. */
const QUESTION_OPTIONS = [
  { id: "q1:choice-1", label: "First", description: "The first option" },
  { id: "q1:choice-2", label: "Second", description: "The second option" },
];

/**
 * One question of a prompt, as Orca lists it.
 *
 * @param overrides - Fields to change or add.
 * @returns The question.
 */
export function promptQuestion(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "q1",
    question: "Which option?",
    header: "Option",
    multiSelect: false,
    options: QUESTION_OPTIONS,
    freeTextQuestionId: "q1",
    skippable: true,
    ...overrides,
  };
}

/** An approval's options where an allow and a standing allow share one id, as a newer Orca might write. */
export const REPEATED_ID_APPROVAL_OPTIONS: readonly Record<string, unknown>[] = [
  { id: "allow", label: "Allow", intent: "allow_once" },
  { id: "allow", label: "Allow for this session", intent: "allow_always" },
  { id: "deny", label: "Deny", intent: "reject_once" },
];

/** A question's options where two share one id; the third's id is its own. */
export const REPEATED_ID_QUESTION_OPTIONS: readonly Record<string, unknown>[] = [
  { id: "q1:choice-2", label: "First" },
  { id: "q1:choice-2", label: "Second" },
  { id: "q1:choice-3", label: "Third" },
];

/**
 * A question's body as Orca reports the stub's `AskUserQuestion`.
 *
 * @param overrides - Fields to change or add.
 * @returns The body.
 */
export function questionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "question",
    question: "Which option?",
    options: QUESTION_OPTIONS,
    freeTextQuestionId: "q1",
    questions: [promptQuestion()],
    resolution: PENDING_RESOLUTION,
    ...overrides,
  };
}

/**
 * `agentSession.item`'s answer for one item.
 *
 * @param itemId - The item's id.
 * @param body - Its body.
 * @param extra - Item fields to change or add, such as `revision` or `shortened`.
 * @returns The answer.
 */
export function itemAnswer(
  itemId: string,
  body: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { item: { itemId, revision: 1, body, sequence: 5, observedAt: 1, ...extra } };
}

/**
 * `agentSession.history`'s answer for a page of one entry.
 *
 * @param itemIds - The pending prompts' ids; `undefined` for an Orca that does not report them.
 * @param fence - The chat's checkpoint; `null` for none.
 * @returns The answer.
 */
export function historyAnswer(
  itemIds: readonly string[] | undefined,
  fence: number | null = CHAT_FENCE,
): Record<string, unknown> {
  return {
    ok: true,
    page: {
      sessionId: CHAT_SESSION_ID,
      direction: "tail",
      items: [],
      ...(fence === null ? {} : { fence }),
      ...(itemIds === undefined ? {} : { actionablePromptIds: [...itemIds] }),
    },
  };
}

/** How a fake chat answers: each method's data, or a function of the call for anything else. */
export interface ChatAnswers {
  /** `agentSession.history`'s answer, or an execution of its own. */
  readonly history: Record<string, unknown> | GateAnswer;
  /** `agentSession.item`'s answer for each item id; any other id is `{ item: null }`. */
  readonly items?: Readonly<Record<string, Record<string, unknown>>>;
  /** Answers both respond methods; Orca's acceptance by default. */
  readonly respond?: GateAnswer;
}

/** Orca's acceptance of an answer. */
export const ACCEPTED_ANSWER = { ok: true, replayed: false } as const;

/**
 * A gate answer for a chat's runtime methods. Any other operation fails the call.
 *
 * @param answers - How each method answers.
 * @returns The gate answer.
 */
export function chatGateAnswer(answers: ChatAnswers): GateAnswer {
  return (call: PolicyCall): PolicyExecution | Promise<PolicyExecution> => {
    const method = call.operation.name;
    if (method === "agentSession.history") {
      const { history } = answers;
      return typeof history === "function" ? history(call) : succeeded(call, history);
    }
    if (method === "agentSession.item") {
      const itemId = call.args.kind === "rpc" ? String(call.args.params?.itemId) : "";
      return succeeded(call, answers.items?.[itemId] ?? { item: null });
    }
    if (method.startsWith("agentSession.respondTo")) {
      return answers.respond?.(call) ?? succeeded(call, ACCEPTED_ANSWER);
    }
    return failed("internal", { message: `unexpected call: ${method}` });
  };
}
