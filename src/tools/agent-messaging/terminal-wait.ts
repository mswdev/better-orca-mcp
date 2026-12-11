import { findAgentInTerminal } from "../../policy/access/agents/agent-in-terminal.js";
import type { AgentRecord } from "../../policy/access/agents/agent-record.js";
import type { ResolvedAgent } from "../../policy/access/agents/agent-resolution.js";
import { throwIfCancelled } from "../_shared/deadline.js";
import { ToolError, toolErrorFromRefusal } from "../_shared/tool-error.js";
import {
  argumentMismatchError,
  INVENTORY_READ_TIMEOUT_MS,
  requireLiveTerminalHandle,
  toAgentStateOutput,
} from "./agent-checks.js";
import { type WaitOutput, type WaitRequest, waitIdentity } from "./wait-result.js";

/**
 * Waiting on a terminal agent: Orca has no wait for a terminal agent's turn, so the inventory is
 * read every {@link POLL_INTERVAL_MS} until the agent settles or the deadline passes, at most
 * `floor(wait / interval) + 1` reads. The agent is followed by its terminal handle, which stays
 * the same when Orca names the agent mid-wait.
 *
 * The agent has settled when:
 * - it waits for a person (`blocked`), however long it has: it can do nothing more until someone
 *   answers, and mail sent to it meanwhile is held;
 * - its turn ended (`done`) after `after`, when given: so the previous turn's end, still shown
 *   just after a send, is not taken for the end of the turn the message started. `after` and the
 *   agent's times are both on the target's clock.
 * `done` carries Orca's outcome only when Orca reports one.
 */

/** Milliseconds between two inventory reads. */
export const POLL_INTERVAL_MS = 2000;

/**
 * The most inventory reads one wait makes, the first included.
 *
 * @param waitMs - The wait.
 * @returns `floor(waitMs / POLL_INTERVAL_MS) + 1`.
 */
export function maxPollsFor(waitMs: number): number {
  return Math.floor(waitMs / POLL_INTERVAL_MS) + 1;
}

/** One terminal wait in progress. */
interface Polling {
  readonly request: WaitRequest;
  readonly handle: string;
  readonly afterMs: number | undefined;
  readonly maxPolls: number;
}

/**
 * Waits on a terminal agent by reading the inventory at a fixed interval.
 *
 * @param request - The wait, with the agent already found (that read is the first poll).
 * @param waitMs - The wait asked for.
 * @returns The settled state, or `timed_out` with the state at the last read.
 * @throws ToolError when a request id was given, when the agent is not live, when it is no
 *   longer listed, when a read fails, or when the client cancels.
 */
export async function waitForTerminal(request: WaitRequest, waitMs: number): Promise<WaitOutput> {
  const { requestId, after } = request.call.input;
  if (requestId !== undefined) {
    throw argumentMismatchError("requestId is for chats; for a terminal agent pass `after`.");
  }
  const handle = requireLiveTerminalHandle(request.resolved);
  const afterMs = after === undefined ? undefined : Date.parse(after);
  const polling = { request, handle, afterMs, maxPolls: maxPollsFor(waitMs) };
  let resolved = request.resolved;
  for (let polls = 1; ; polls += 1) {
    const settled = settledFields(resolved.agent, afterMs);
    if (settled !== undefined || polls >= polling.maxPolls || request.deadline.hasPassed()) {
      return terminalResult(polling, resolved, { polls, settled });
    }
    resolved = await pollAgain(polling);
  }
}

/** Pauses for the interval (or what is left), then reads the agent in its terminal again. */
async function pollAgain(polling: Polling): Promise<ResolvedAgent> {
  const { request } = polling;
  const signal = request.call.caller.signal;
  await request.timing.sleep(Math.min(POLL_INTERVAL_MS, request.deadline.remainingMs()), signal);
  throwIfCancelled(signal);
  const outcome = await findAgentInTerminal(request.call.caller, {
    target: request.target,
    terminalHandle: polling.handle,
    timeoutMs: INVENTORY_READ_TIMEOUT_MS,
  });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromRefusal(outcome);
  }
  if (outcome.answer === undefined) {
    throw new ToolError({
      code: "agent_not_found",
      message: "The agent is no longer listed in its terminal: it exited, or its terminal closed.",
      target: request.target.name,
      retryable: false,
    });
  }
  return outcome.answer;
}

/** The status fields of a settled agent, or `undefined` while it has not settled. */
function settledFields(
  agent: AgentRecord,
  afterMs: number | undefined,
): Pick<WaitOutput, "status" | "outcome" | "blockedOn"> | undefined {
  if (agent.state === "waiting_for_user") {
    return {
      status: "blocked",
      ...(agent.blockedOn === undefined ? {} : { blockedOn: agent.blockedOn }),
    };
  }
  const startedAt = agent.stateStartedAt ?? agent.updatedAt;
  if (agent.state !== "done" || (afterMs !== undefined && startedAt <= afterMs)) {
    return undefined;
  }
  const outcome = agent.lastTurnOutcome;
  return { status: "done", ...(outcome === undefined ? {} : { outcome }) };
}

/** The result: settled, or timed out with the last state. */
function terminalResult(
  polling: Polling,
  resolved: ResolvedAgent,
  progress: { readonly polls: number; readonly settled: ReturnType<typeof settledFields> },
): WaitOutput {
  const { after } = polling.request.call.input;
  return {
    ...waitIdentity(polling.request, "terminal"),
    ...(progress.settled ?? { status: "timed_out" }),
    ...(after === undefined ? {} : { after }),
    polls: progress.polls,
    agentState: toAgentStateOutput(resolved),
  };
}
