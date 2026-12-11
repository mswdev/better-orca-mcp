import { z } from "zod";
import { MAX_TARGET_NAME_LENGTH, type Target } from "../../fleet/target.js";
import { MAX_AGENT_REFERENCE_LENGTH } from "../../policy/access/agents/agent-reference.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import {
  authorizeGated,
  type GatedAuthorization,
} from "../../policy/access/gated-authorization.js";
import { callGated } from "../../policy/access/gated-call.js";
import { AGENT_SEND_OPERATION } from "../../policy/access/operations/messaging/agent-send.js";
import {
  MAIL_SENDER_LABEL,
  MAIL_SUBJECT,
  ORCHESTRATION_SEND_OPERATION,
  type OrchestrationSendAnswer,
} from "../../policy/access/operations/messaging/orchestration-send.js";
import { resolveTarget } from "../../policy/access/target-resolution.js";
import { toolErrorFromActionRefusal } from "../_shared/action-errors.js";
import { clientTextSchema } from "../_shared/client-text.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import { toKeyword } from "../_shared/untrusted-text.js";
import {
  findNamedAgent,
  ORCA_TIME_PATTERN,
  requireChatSessionId,
  requireLiveTerminalHandle,
  unsupportedKindError,
} from "./agent-checks.js";

/** The tool's name. */
export const ORCA_AGENT_SEND_TOOL_NAME = "orca_agent_send";
/** The longest message, in UTF-8 bytes: far below the operating system's limit on one argument. */
export const MAX_MESSAGE_BYTES = 16_384;
/** The warning Orca gives when it stored the message but cannot notify the agent yet. */
export const DELIVERY_HELD_WARNING = "recipient_delivery_held";

/** What Orca calls each admission stage of a chat message. */
const CHAT_STAGES: ReadonlyMap<string, string> = new Map([
  ["admitted_queued", "queued"],
  ["admitted_submitted", "submitted"],
]);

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
    .describe("The agent's reference, from orca_agent_list or orca_work_start."),
  message: clientTextSchema({ maxBytes: MAX_MESSAGE_BYTES, allowLineBreaks: true }).describe(
    `The message, at most ${MAX_MESSAGE_BYTES} bytes. Line feeds and tabs are kept; other control characters are refused.`,
  ),
});

const OutputSchema = z.object({
  target: z.string(),
  agent: z.string().describe("The reference you passed."),
  kind: z
    .enum(["chat", "terminal"])
    .describe("How the message went: into a chat, or as mail to a terminal agent."),
  status: z
    .literal("accepted")
    .describe(
      "Orca accepted the message. This is not delivery: the agent may not have read it yet.",
    ),
  requestId: z
    .string()
    .optional()
    .describe(
      "For a chat: pass it to orca_agent_wait to wait for the turn that takes this message.",
    ),
  stage: z
    .string()
    .optional()
    .describe("For a chat: `queued` behind a running turn, or `submitted` to the agent."),
  held: z
    .boolean()
    .optional()
    .describe("For a terminal agent: Orca stored the mail but cannot notify the agent yet."),
  heldReason: z.literal(DELIVERY_HELD_WARNING).optional(),
  warnings: z
    .array(z.string())
    .describe("Orca's warning codes, for example `legacy_terminal_recipient`."),
  sentAt: z
    .string()
    .optional()
    .describe(
      "For a terminal agent: when Orca stored the mail, on the target's clock; pass it as `after` to orca_agent_wait.",
    ),
});

type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;

const DESCRIPTION = [
  "Send a message to one coding agent that Orca runs. Name the agent by target and the reference orca_agent_list gives.",
  "A chat gets the message as its next turn (queued behind a running turn). A terminal agent gets it as Orca mail:",
  "Orca types only a one-line notice into its terminal, from the sender `better-orca-mcp`, and the agent reads the mail itself.",
  "Mail to an agent at a question or permission prompt is held (`held: true`) and released once the agent is idle again.",
  "The result says only that Orca accepted the message, never that the agent read or answered it: use orca_agent_wait for that.",
  "A terminal that Orca does not report as hosting a live agent is refused and nothing is sent.",
].join(" ");

/** `orca_agent_send`: a message to a chat (`agent send`) or to a terminal agent's mailbox (`orchestration send`). */
export const ORCA_AGENT_SEND_TOOL = defineTool<Input, Output>({
  name: ORCA_AGENT_SEND_TOOL_NAME,
  title: "Send a message to an Orca agent",
  description: DESCRIPTION,
  input: InputSchema,
  output: OutputSchema,
  // The worst case: a message steers an agent that can change files. Each call sends again.
  annotations: {
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  handle: sendToAgent,
});

/** The two ways to send, each with the gate's decision for it. */
interface SendRoutes {
  readonly chat: GatedAuthorization;
  readonly terminal: GatedAuthorization;
}

/** One send, once the agent is found. */
interface SendRequest {
  readonly call: ToolCall<Input>;
  readonly target: Target;
  readonly resolved: ResolvedAgent;
  readonly authorization: GatedAuthorization;
}

/**
 * Order: authorize both routes (no backend call); refuse when neither is allowed. Then resolve
 * the agent (two reads), check the route its kind needs is allowed and, for a terminal, that it
 * hosts a live agent. Only then the one call that sends.
 */
async function sendToAgent(call: ToolCall<Input>): Promise<Output> {
  const target = await resolveTarget(call.dependencies.targets, call.input.target);
  const routes = await authorizeRoutes(call, target);
  if (routes.chat.status === "denied" && routes.terminal.status === "denied") {
    throw toolErrorFromActionRefusal(routes.chat);
  }
  const resolved = await findNamedAgent(call.caller, target, call.input.agent);
  if (resolved.agent.kind === "chat") {
    return sendToChat({ call, target, resolved, authorization: routes.chat });
  }
  if (resolved.agent.kind === "terminal") {
    return sendToTerminal({ call, target, resolved, authorization: routes.terminal });
  }
  throw unsupportedKindError(resolved);
}

/** Asks the gate about both routes, at once. */
async function authorizeRoutes(call: ToolCall<Input>, target: Target): Promise<SendRoutes> {
  const [chat, terminal] = await Promise.all([
    authorizeGated(call.caller, { target, operation: AGENT_SEND_OPERATION }),
    authorizeGated(call.caller, { target, operation: ORCHESTRATION_SEND_OPERATION }),
  ]);
  return { chat, terminal };
}

/** `agent send` to the chat's Orca session id. */
async function sendToChat(request: SendRequest): Promise<Output> {
  const { call, target, resolved, authorization } = request;
  if (authorization.status === "denied") {
    throw toolErrorFromActionRefusal(authorization);
  }
  const input = { flags: { id: requireChatSessionId(resolved), text: call.input.message } };
  const outcome = await callGated(call.caller, { target, operation: AGENT_SEND_OPERATION, input });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromActionRefusal(outcome);
  }
  const { receipt } = outcome.answer;
  return {
    ...acceptedFields(call.input, target),
    kind: "chat",
    requestId: receipt.requestId,
    stage: CHAT_STAGES.get(receipt.delivery) ?? toKeyword(receipt.delivery),
    warnings: [],
  };
}

/** `orchestration send` to the terminal agent's handle, from the fixed sender. */
async function sendToTerminal(request: SendRequest): Promise<Output> {
  const { call, target, resolved, authorization } = request;
  if (authorization.status === "denied") {
    throw toolErrorFromActionRefusal(authorization);
  }
  const to = requireLiveTerminalHandle(resolved);
  const flags = { to, from: MAIL_SENDER_LABEL, subject: MAIL_SUBJECT, body: call.input.message };
  const outcome = await callGated(call.caller, {
    target,
    operation: ORCHESTRATION_SEND_OPERATION,
    input: { flags },
  });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromActionRefusal(outcome);
  }
  return { ...acceptedFields(call.input, target), kind: "terminal", ...mailFields(outcome.answer) };
}

/** The fields every accepted send reports. */
function acceptedFields(input: Input, target: Target): Pick<Output, "target" | "agent" | "status"> {
  return { target: target.name, agent: input.agent, status: "accepted" };
}

/** Held, warnings and the stored time of a mail send. */
function mailFields(
  answer: OrchestrationSendAnswer,
): Pick<Output, "held" | "heldReason" | "warnings" | "sentAt"> {
  const warnings = (answer.warnings ?? []).map((warning) => toKeyword(warning.code));
  const held = warnings.includes(DELIVERY_HELD_WARNING);
  const createdAt = answer.message?.created_at;
  return {
    held,
    ...(held ? { heldReason: DELIVERY_HELD_WARNING } : {}),
    warnings,
    ...(createdAt !== undefined && ORCA_TIME_PATTERN.test(createdAt) ? { sentAt: createdAt } : {}),
  };
}
