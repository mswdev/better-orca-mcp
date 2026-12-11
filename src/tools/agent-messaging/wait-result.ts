import { z } from "zod";
import type { Target } from "../../fleet/target.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import type { Deadline, PollTiming } from "../_shared/deadline.js";
import type { ToolCall } from "../_shared/define-tool.js";
import { AgentStateSchema } from "./agent-checks.js";

/**
 * What `orca_agent_wait` returns, and what each way of waiting is given. Every status is a
 * result, never an error: a wait that times out, or whose outcome Orca cannot prove, still
 * answered the question it was asked.
 */

/** Every status a wait reports. */
export const WAIT_STATUSES = [
  "done",
  "blocked",
  "timed_out",
  "unproven",
  "fenced",
  "refused",
] as const;

/** One of {@link WAIT_STATUSES}. */
export type WaitStatus = (typeof WAIT_STATUSES)[number];

/** The arguments of `orca_agent_wait`, as the handler sees them. */
export interface WaitInput {
  readonly target: string;
  readonly agent: string;
  readonly requestId?: string;
  readonly after?: string;
  readonly timeoutSeconds: number;
}

/** The result of `orca_agent_wait`. */
export const WaitOutputSchema = z.object({
  target: z.string(),
  agent: z.string().describe("The reference you passed: pass it again to wait again."),
  kind: z.enum(["chat", "terminal"]),
  status: z
    .enum(WAIT_STATUSES)
    .describe(
      "`done`: the turn ended (see outcome). `blocked`: the agent waits for a person (see blockedOn). `timed_out`: nothing settled in time; call again. `unproven`: Orca could not determine the outcome (see reason). `fenced` and `refused` (chats): Orca would not judge this request (see reason).",
    ),
  outcome: z
    .enum(["success", "failure", "cancellation"])
    .optional()
    .describe(
      "For done: how the turn ended, as Orca reports it. Absent when Orca does not say: never read absence as success.",
    ),
  turn: z
    .string()
    .optional()
    .describe(
      "For a chat's done: `own`, or `shared` when the message joined a turn another message opened.",
    ),
  blockedOn: z
    .enum(["question", "permission", "sign_in"])
    .optional()
    .describe("For blocked: what the agent waits for, when Orca says."),
  stage: z
    .string()
    .optional()
    .describe("For a chat: how far the message got, `queued`, `submitted` or `turn_running`."),
  reason: z.string().optional().describe("For unproven, fenced and refused: Orca's reason word."),
  requestId: z
    .string()
    .optional()
    .describe("For a chat: the request waited on; pass it again to wait again."),
  after: z
    .string()
    .optional()
    .describe("For a terminal agent: the `after` waited from; pass it again to wait again."),
  polls: z
    .number()
    .int()
    .optional()
    .describe("For a terminal agent: how many times the inventory was read."),
  agentState: AgentStateSchema.optional().describe(
    "For a terminal agent: its state at the last read.",
  ),
});

/** The result of `orca_agent_wait`. */
export type WaitOutput = z.infer<typeof WaitOutputSchema>;

/** One wait, once the agent is found. */
export interface WaitRequest {
  readonly call: ToolCall<WaitInput>;
  readonly target: Target;
  readonly resolved: ResolvedAgent;
  readonly deadline: Deadline;
  readonly timing: PollTiming;
}

/**
 * The fields every wait result starts with.
 *
 * @param request - The wait.
 * @param kind - The agent's kind.
 * @returns Target, reference and kind.
 */
export function waitIdentity(
  request: WaitRequest,
  kind: WaitOutput["kind"],
): Pick<WaitOutput, "target" | "agent" | "kind"> {
  return { target: request.target.name, agent: request.call.input.agent, kind };
}
