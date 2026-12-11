import { z } from "zod";
import { MAX_TARGET_NAME_LENGTH, type Target } from "../../fleet/target.js";
import { findAgentInTerminal } from "../../policy/access/agents/agent-in-terminal.js";
import { MAX_AGENT_REFERENCE_LENGTH } from "../../policy/access/agents/agent-reference.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import { authorizeGated } from "../../policy/access/gated-authorization.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { TERMINAL_SEND_OPERATION } from "../../policy/access/operations/messaging/terminal-send.js";
import { resolveTarget } from "../../policy/access/target-resolution.js";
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
import { type PromptAnswer, typeAnswer } from "./prompt-answer.js";

/** The tool's name. */
export const ORCA_AGENT_RESPOND_TOOL_NAME = "orca_agent_respond";
/** The longest answer to a question, in UTF-8 bytes. */
export const MAX_ANSWER_TEXT_BYTES = 2048;
/** One choice key: a digit or a letter, as agent CLIs number or letter their options. */
export const CHOICE_KEY_PATTERN = /^[0-9A-Za-z]$/;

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
      enter: z.boolean().describe("Whether one Enter was sent after the text."),
    })
    .describe("Exactly what was typed. This is not proof the prompt took it: see agentState."),
  bytesWritten: z.number().int().describe("The bytes Orca wrote into the terminal in all."),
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
  "Answer a question or a permission prompt that a coding agent shows in an Orca terminal, by typing into that terminal.",
  "A permission prompt takes `choice`, one option key typed without Enter; a question takes `text`, typed and then submitted with Enter.",
  "Only an agent that Orca reports live and waiting on a question or a permission is answered; anything else is refused and nothing is typed.",
  "Orca must report what the agent waits for: an agent that does not report it is refused (prompt_not_reported); answer it in Orca.",
  "Chats are refused (not_supported): answer them in Orca.",
  "The result says what was typed and the agent's state at one read afterwards; it does not claim the prompt took the answer.",
  "Mail held for the agent is released once it is idle again.",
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

/**
 * Order: read the answer from the arguments; authorize `terminal send` (no backend call); resolve
 * the agent (two reads); check it is a live terminal agent waiting on a question or permission
 * that this answer fits; type it; read the agent once more.
 */
async function respondToAgent(call: ToolCall<Input>): Promise<Output> {
  const answer = readAnswer(call.input);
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

/** Exactly one of `choice` and `text`. */
function readAnswer(input: Input): PromptAnswer {
  if (input.choice !== undefined && input.text === undefined) {
    return { kind: "choice", key: input.choice };
  }
  if (input.text !== undefined && input.choice === undefined) {
    return { kind: "text", text: input.text };
  }
  throw argumentMismatchError(
    "Pass exactly one of `choice` (a permission prompt) and `text` (a question).",
  );
}

/** The prompt the agent shows, when this tool can answer it. */
function requireAnswerablePrompt(resolved: ResolvedAgent): "permission" | "question" {
  const { agent } = resolved;
  if (agent.kind === "chat") {
    throw refusal(
      "not_supported",
      "A chat's prompts take structured answers, which this server does not offer yet; answer it in Orca.",
      agent.target,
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
