import { z } from "zod";
import { MAX_TARGET_NAME_LENGTH, type Target } from "../../fleet/target.js";
import { findAgentInTerminal } from "../../policy/access/agents/agent-in-terminal.js";
import { MAX_AGENT_REFERENCE_LENGTH } from "../../policy/access/agents/agent-reference.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import { authorizeGated } from "../../policy/access/gated-authorization.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import {
  MAX_ANSWER_IDENTIFIER_LENGTH,
  MAX_ANSWERED_QUESTIONS,
  MAX_PICKED_OPTIONS,
} from "../../policy/access/operations/chats/chat-answers.js";
import { MAX_PROMPT_REFERENCE_LENGTH } from "../../policy/access/operations/chats/prompt-view.js";
import { TERMINAL_SEND_OPERATION } from "../../policy/access/operations/messaging/terminal-send.js";
import { resolveTarget } from "../../policy/access/target-resolution.js";
import { UNTRUSTED_CONTENT_NOTE } from "../../policy/access/untrusted-text.js";
import { toolErrorFromActionRefusal } from "../_shared/action-errors.js";
import { clientTextSchema } from "../_shared/client-text.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { ToolError, type ToolErrorCode } from "../_shared/tool-error.js";
import {
  AgentStateSchema,
  argumentMismatchError,
  findNamedAgent,
  INVENTORY_READ_TIMEOUT_MS,
  requireLiveTerminalHandle,
  toAgentStateOutput,
  unsupportedKindError,
} from "./agent-checks.js";
import { type ClientChatAnswer, MAX_CHAT_ANSWER_TEXT_BYTES } from "./chat-answer.js";
import { respondInChat } from "./chat-respond.js";
import { type PromptAnswer, typeAnswer } from "./prompt-answer.js";

/** The tool's name. */
export const ORCA_AGENT_RESPOND_TOOL_NAME = "orca_agent_respond";
/** The longest answer to a question, in UTF-8 bytes. */
export const MAX_ANSWER_TEXT_BYTES = 2048;
/** One choice key: a digit or a letter, as agent CLIs number or letter their options. */
export const CHOICE_KEY_PATTERN = /^[0-9A-Za-z]$/;

/** An option or question id, as Orca takes it in an answer. */
const AnswerIdSchema = z.string().min(1).max(MAX_ANSWER_IDENTIFIER_LENGTH);

const InputSchema = z.strictObject({
  target: z
    .string()
    .min(1)
    .max(MAX_TARGET_NAME_LENGTH)
    .describe("A target name from orca_targets."),
  agent: z
    .string()
    .min(1)
    .max(MAX_AGENT_REFERENCE_LENGTH)
    .describe("The agent's reference, from orca_agent_list."),
  choice: z
    .string()
    .regex(CHOICE_KEY_PATTERN)
    .optional()
    .describe(
      "For a permission prompt: the key of the option, one digit or letter (Claude Code: 1 yes, 2 yes and don't ask again, 3 no). Typed without Enter.",
    ),
  text: clientTextSchema({ maxBytes: MAX_ANSWER_TEXT_BYTES, allowLineBreaks: false })
    .optional()
    .describe(
      `For a question: the answer, one line of at most ${MAX_ANSWER_TEXT_BYTES} bytes with no control characters. Typed, then submitted with one Enter.`,
    ),
  prompt: z
    .string()
    .min(1)
    .max(MAX_PROMPT_REFERENCE_LENGTH)
    .optional()
    .describe(
      "For a chat: the pending prompt's `prompt`, from orca_agent_read. The answer goes to that prompt as it was read, or nowhere.",
    ),
  option: AnswerIdSchema.optional().describe(
    "For a chat: the id of the option to pick, for an approval or for a prompt with one question.",
  ),
  answers: z
    .array(
      z.strictObject({
        question: AnswerIdSchema.describe("The question's id, from orca_agent_read."),
        options: z
          .array(AnswerIdSchema)
          .max(MAX_PICKED_OPTIONS)
          .optional()
          .describe("The ids of the options picked."),
        text: clientTextSchema({ maxBytes: MAX_CHAT_ANSWER_TEXT_BYTES, allowLineBreaks: true })
          .optional()
          .describe(
            `Your own words, for a question that takes text (\`takesText\`); at most ${MAX_CHAT_ANSWER_TEXT_BYTES} bytes.`,
          ),
      }),
    )
    .min(1)
    .max(MAX_ANSWERED_QUESTIONS)
    .optional()
    .describe(
      "For a chat's question prompt: one entry per question answered; a skippable question may be left out.",
    ),
});

const OutputSchema = z.object({
  target: z.string(),
  agent: z.string().describe("The reference you passed."),
  prompt: z
    .enum(["permission", "question"])
    .describe("The prompt the agent showed when the answer was typed."),
  sent: z
    .object({
      choice: z.string().optional(),
      text: z.string().optional(),
      enter: z
        .boolean()
        .optional()
        .describe("For a terminal: whether one Enter was sent after the text."),
      option: z.string().optional().describe("For a chat: the option picked."),
      answers: z
        .array(
          z.object({
            options: z.array(z.string()),
            text: z.boolean().describe("Whether your text went with this answer."),
            untrusted: z.object({
              question: z
                .string()
                .optional()
                .describe(
                  "The question's id, as orca_agent_read shows it; absent when it holds text this server does not pass on.",
                ),
            }),
          }),
        )
        .optional()
        .describe("For a chat: the answers sent, one per question."),
    })
    .describe(
      "Exactly what was typed into a terminal, or sent to a chat. For a terminal this is not proof the prompt took it: see agentState. A chat's answer was accepted by Orca.",
    ),
  bytesWritten: z
    .number()
    .int()
    .optional()
    .describe("For a terminal: the bytes Orca wrote into it in all."),
  after: z
    .enum(["listed", "not_listed", "unread"])
    .describe(
      "One fresh read afterwards: the agent is still listed, is no longer listed, or the read failed.",
    ),
  agentState: AgentStateSchema.optional().describe("The agent's state at that read, when listed."),
});

type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;

const DESCRIPTION = [
  "Answer a question or a permission prompt (an approval) that a coding agent waits on, in an Orca terminal or an Orca chat.",
  "Terminal agent: a permission prompt takes `choice`, one option key typed without Enter; a question takes `text`, typed and then submitted with Enter.",
  "Only a terminal agent that Orca reports live and waiting on a question or a permission is answered; one that does not say what it waits for is refused (prompt_not_reported).",
  "Chat: read the pending prompt with orca_agent_read, then pass its `prompt` with `option` (an approval, or a prompt with one question) or `answers` (one per question).",
  "The answer goes only to that prompt as it was read: if it was answered or changed since, nothing is sent (prompt_changed).",
  "Answering a chat's question needs the message tier; an approval can let the agent run commands, so it needs a full tier.",
  "This server never allows an approval it could not show whole, or one the agent lets only a person allow (person_required); refusing it still works, or answer it in Orca. A chat prompt whose options share an id is not answered here at all (not_supported): answer it in Orca.",
  "Each chat answer gets a fresh operation id. If an answer times out it may still have landed: read the chat before answering again. Once Orca has recorded an answer this tool refuses another to the same prompt, and Orca never applies two answers to one prompt.",
  "The result says what was sent, with a chat question's id under `untrusted`, and the agent's state at one read afterwards.",
  "Mail held for the agent is released once it is idle again.",
  UNTRUSTED_CONTENT_NOTE,
].join(" ");

/** `orca_agent_respond`: one answer typed with `terminal send`. */
export const ORCA_AGENT_RESPOND_TOOL = defineTool<Input, Output>({
  name: ORCA_AGENT_RESPOND_TOOL_NAME,
  title: "Answer an Orca agent's prompt",
  description: DESCRIPTION,
  input: InputSchema,
  output: OutputSchema,
  // The worst case: granting a permission lets the agent run a command. Typing twice answers twice.
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  handle: respondToAgent,
});

/** The answer's form: typed into a terminal, or sent to a chat's prompt. */
type AnswerForm =
  | { readonly kind: "terminal"; readonly answer: PromptAnswer }
  | { readonly kind: "chat"; readonly answer: ClientChatAnswer };

/** Routes the answer by its form. */
async function respondToAgent(call: ToolCall<Input>): Promise<Output> {
  const form = readAnswerForm(call.input);
  if (form.kind === "terminal") {
    return respondInTerminal(call, form.answer);
  }
  const target = await resolveTarget(call.dependencies.targets, call.input.target);
  const context = { caller: call.caller, target, reference: call.input.agent };
  return {
    target: target.name,
    agent: call.input.agent,
    ...(await respondInChat(context, form.answer)),
  };
}

/**
 * Order: authorize `terminal send` (no backend call); resolve the agent (two reads); check it is
 * a live terminal agent waiting on a question or permission that this answer fits; type it; read
 * the agent once more.
 */
async function respondInTerminal(call: ToolCall<Input>, answer: PromptAnswer): Promise<Output> {
  const target = await resolveTarget(call.dependencies.targets, call.input.target);
  const authorization = await authorizeGated(call.caller, {
    target,
    operation: TERMINAL_SEND_OPERATION,
  });
  if (authorization.status !== "allowed") {
    throw toolErrorFromActionRefusal(authorization);
  }
  const resolved = await findNamedAgent(call.caller, target, call.input.agent);
  const prompt = requireAnswerablePrompt(resolved);
  requireFittingAnswer(prompt, answer);
  const handle = requireLiveTerminalHandle(resolved);
  const bytesWritten = await typeAnswer({ caller: call.caller, target, handle }, answer);
  return {
    target: target.name,
    agent: call.input.agent,
    prompt,
    sent:
      answer.kind === "choice"
        ? { choice: answer.key, enter: false }
        : { text: answer.text, enter: true },
    bytesWritten,
    ...(await readAfter(call.caller, target, handle)),
  };
}

/** The two forms' arguments. */
const TERMINAL_FORM = "`choice` or `text` (an agent in a terminal)";
const CHAT_FORM = "`prompt` with `option` or `answers` (a chat)";

/** One form, whole: a terminal's `choice` or `text`, or a chat's `prompt` with one answer. */
function readAnswerForm(input: Input): AnswerForm {
  const isChat = [input.prompt, input.option, input.answers].some((value) => value !== undefined);
  const isTerminal = input.choice !== undefined || input.text !== undefined;
  if (isChat && isTerminal) {
    throw argumentMismatchError(`Pass either ${TERMINAL_FORM} or ${CHAT_FORM}, not both.`);
  }
  if (!isChat) {
    return { kind: "terminal", answer: readAnswer(input) };
  }
  const hasOneAnswer = (input.option === undefined) !== (input.answers === undefined);
  if (input.prompt === undefined || !hasOneAnswer) {
    throw argumentMismatchError(
      "A chat's answer takes `prompt` (from orca_agent_read) with exactly one of `option` and `answers`.",
    );
  }
  const { prompt, option, answers } = input;
  return {
    kind: "chat",
    answer: {
      prompt,
      ...(option === undefined ? {} : { option }),
      ...(answers === undefined ? {} : { answers }),
    },
  };
}

/** Exactly one of `choice` and `text`. */
function readAnswer(input: Input): PromptAnswer {
  if (input.choice !== undefined && input.text === undefined) {
    return { kind: "choice", key: input.choice };
  }
  if (input.text !== undefined && input.choice === undefined) {
    return { kind: "text", text: input.text };
  }
  throw argumentMismatchError(
    `Pass exactly one of \`choice\` (a permission prompt) and \`text\` (a question) for an agent in a terminal, or ${CHAT_FORM}.`,
  );
}

/** The prompt the agent shows, when this tool can answer it. */
function requireAnswerablePrompt(resolved: ResolvedAgent): "permission" | "question" {
  const { agent } = resolved;
  if (agent.kind === "chat") {
    throw argumentMismatchError(
      `This agent is a chat: answer it with ${CHAT_FORM}; read its pending prompt with orca_agent_read. Nothing was typed.`,
    );
  }
  if (agent.kind !== "terminal") {
    throw unsupportedKindError(resolved);
  }
  requireLiveTerminalHandle(resolved);
  if (agent.state !== "waiting_for_user") {
    throw refusal(
      "agent_not_waiting",
      "The agent is not waiting on a question or a permission prompt.",
      agent.target,
    );
  }
  if (agent.blockedOn === undefined) {
    throw refusal(
      "prompt_not_reported",
      "Orca does not report what this agent is waiting for, so a question cannot be told from a permission prompt. Read its screen and answer it in Orca, or with Orca's generic terminal input at a tier that allows it.",
      agent.target,
    );
  }
  if (agent.blockedOn === "sign_in") {
    throw refusal(
      "not_supported",
      "The agent waits for a sign-in, which is done in Orca, not answered here.",
      agent.target,
    );
  }
  return agent.blockedOn;
}

/** A permission takes a choice key; a question takes text. */
function requireFittingAnswer(prompt: "permission" | "question", answer: PromptAnswer): void {
  if (prompt === "permission" && answer.kind !== "choice") {
    throw argumentMismatchError(
      "The agent shows a permission prompt: answer it with `choice`. Nothing was typed.",
    );
  }
  if (prompt === "question" && answer.kind !== "text") {
    throw argumentMismatchError(
      "The agent asks a question: answer it with `text`. Nothing was typed.",
    );
  }
}

/** A refusal before anything was typed. */
function refusal(code: ToolErrorCode, message: string, target: string): ToolError {
  return new ToolError({
    code,
    message: `${message} Nothing was typed.`,
    target,
    retryable: false,
    effect: "none",
  });
}

/** One fresh read of the agent in its terminal; never fails the call, which has already typed. */
async function readAfter(
  caller: GatedCaller,
  target: Target,
  handle: string,
): Promise<Pick<Output, "after" | "agentState">> {
  const outcome = await findAgentInTerminal(caller, {
    target,
    terminalHandle: handle,
    timeoutMs: INVENTORY_READ_TIMEOUT_MS,
  });
  if (outcome.status !== "succeeded") {
    return { after: "unread" };
  }
  if (outcome.answer === undefined) {
    return { after: "not_listed" };
  }
  return { after: "listed", agentState: toAgentStateOutput(outcome.answer) };
}
