import { z } from "zod";
import { MAX_TARGET_NAME_LENGTH } from "../../fleet/target.js";
import { MAX_AGENT_REFERENCE_LENGTH } from "../../policy/access/agents/agent-reference.js";
import {
  REQUEST_ID_PATTERN,
  wholeValuePattern,
} from "../../policy/access/operations/flag-patterns.js";
import { resolveTarget } from "../../policy/access/target-resolution.js";
import { type PollTiming, REAL_POLL_TIMING } from "../_shared/deadline.js";
import { defineTool, type ToolCall } from "../_shared/define-tool.js";
import type { ToolRegistration } from "../_shared/tool-context.js";
import { findNamedAgent, ORCA_TIME_PATTERN, unsupportedKindError } from "./agent-checks.js";
import { waitForChat } from "./chat-wait.js";
import { POLL_INTERVAL_MS, waitForTerminal } from "./terminal-wait.js";
import { type WaitInput, type WaitOutput, WaitOutputSchema } from "./wait-result.js";

/** The tool's name. */
export const ORCA_AGENT_WAIT_TOOL_NAME = "orca_agent_wait";
/**
 * The longest wait, in seconds. With `agent wait`'s own grace on top the call stays well under
 * a minute, the MCP client's usual request timeout, and the wait itself under the default
 * backend call timeout (`ORCA_MCP_CALL_TIMEOUT_MS`, 30 seconds).
 */
export const MAX_WAIT_SECONDS = 25;
/** The wait when the client does not say, in seconds. */
export const DEFAULT_WAIT_SECONDS = 15;

/** Milliseconds in a second. */
const MS_PER_SECOND = 1000;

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
    .describe("The agent's reference, from orca_agent_list, orca_agent_send or orca_work_start."),
  requestId: z
    .string()
    .regex(wholeValuePattern(REQUEST_ID_PATTERN))
    .optional()
    .describe("For a chat (required): the requestId orca_agent_send returned."),
  after: z
    .string()
    .regex(ORCA_TIME_PATTERN)
    .optional()
    .describe(
      "For a terminal agent: the sentAt orca_agent_send returned, so an earlier turn's end is not taken for this one's.",
    ),
  timeoutSeconds: z
    .number()
    .int()
    .min(1)
    .max(MAX_WAIT_SECONDS)
    .default(DEFAULT_WAIT_SECONDS)
    .describe(`How long to wait, at most ${MAX_WAIT_SECONDS} seconds. On timed_out, call again.`),
});

const DESCRIPTION = [
  "Wait, for a bounded time, until an Orca coding agent's turn ends or it needs a person.",
  "For a chat, pass the requestId from orca_agent_send: Orca judges the turn that took that message.",
  `For a terminal agent, the agent's state is read every ${POLL_INTERVAL_MS / MS_PER_SECOND} seconds; pass orca_agent_send's sentAt as after.`,
  "Statuses: done (with outcome success, failure or cancellation when Orca reports it), blocked (with blockedOn question, permission or sign_in),",
  "timed_out (call again with the same arguments), unproven (Orca could not determine the outcome; see reason), and for chats fenced or refused.",
  "A blocked terminal agent can be answered with orca_agent_respond. This tool sends nothing.",
].join(" ");

/**
 * Builds `orca_agent_wait` with a given clock and timer, so tests can count polls without
 * waiting.
 *
 * @param timing - The deadline factory and the pause.
 * @returns The tool's registration.
 */
export function createAgentWaitTool(timing: PollTiming): ToolRegistration {
  return defineTool<WaitInput, WaitOutput>({
    name: ORCA_AGENT_WAIT_TOOL_NAME,
    title: "Wait for an Orca agent",
    description: DESCRIPTION,
    input: InputSchema,
    output: WaitOutputSchema,
    // Reads only; waiting again is safe and gives the latest verdict.
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handle: (call) => waitForAgent(call, timing),
  });
}

/** `orca_agent_wait`: `agent wait` for a chat, inventory polling for a terminal agent. */
export const ORCA_AGENT_WAIT_TOOL = createAgentWaitTool(REAL_POLL_TIMING);

/** One deadline for the whole call; the agent's kind, from a fresh inventory, picks the way to wait. */
async function waitForAgent(call: ToolCall<WaitInput>, timing: PollTiming): Promise<WaitOutput> {
  const waitMs = call.input.timeoutSeconds * MS_PER_SECOND;
  const deadline = timing.startDeadline(waitMs);
  const target = await resolveTarget(call.dependencies.targets, call.input.target);
  const resolved = await findNamedAgent(call.caller, target, call.input.agent);
  const request = { call, target, resolved, deadline, timing };
  if (resolved.agent.kind === "chat") {
    return waitForChat(request);
  }
  if (resolved.agent.kind === "terminal") {
    return waitForTerminal(request, waitMs);
  }
  throw unsupportedKindError(resolved);
}
