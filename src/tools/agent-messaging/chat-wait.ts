import { callGated } from "../../policy/access/gated-call.js";
import {
  AGENT_WAIT_CALL_GRACE_MS,
  AGENT_WAIT_OPERATION,
  type AgentWaitAnswer,
} from "../../policy/access/operations/messaging/agent-wait.js";
import { toKeyword } from "../../policy/access/untrusted-text.js";
import { ToolError, toolErrorFromRefusal } from "../_shared/tool-error.js";
import { argumentMismatchError } from "./agent-checks.js";
import { type WaitOutput, type WaitRequest, waitIdentity } from "./wait-result.js";

/**
 * Waiting on a chat: one `agent wait <requestId>` with what is left of the deadline, the request
 * id `orca_agent_send` returned. Orca judges the turn that took that message, so the result is
 * Orca's verdict, passed through:
 * - `done` with Orca's outcome (a failed and an aborted turn both read `failure` at the pinned
 *   release) and whether the turn was the message's own;
 * - `timed_out` with the stage the message reached, reported as `blocked` when Orca says the
 *   turn waits on a question or a permission;
 * - `unproven`, `fenced` and `refused` with Orca's reason.
 *
 * Orca reference (pinned commit): `AgentWaitVerdict` in
 * `src/shared/agent-conversations/agent-conversation-contracts.ts`.
 */

/** Milliseconds in a second. */
const MS_PER_SECOND = 1000;
/** The shortest `--timeout` Orca takes, in seconds. */
const MIN_WAIT_SECONDS = 1;

/** The turn outcomes Orca reports for a done turn. */
const TURN_OUTCOMES: ReadonlySet<string> = new Set(["success", "failure", "cancellation"]);
/** What a timed-out chat turn can wait on. */
const CHAT_BLOCKED_ON: ReadonlySet<string> = new Set(["question", "permission"]);
/** Verdicts that carry only Orca's reason. */
const REASON_STATUSES: ReadonlySet<string> = new Set(["unproven", "fenced", "refused"]);

/**
 * Waits on a chat's turn.
 *
 * @param request - The wait, with the chat already found.
 * @returns Orca's verdict.
 * @throws ToolError when no request id was given, when `after` was given, when the request id
 *   belongs to another chat, or when `agent wait` failed.
 */
export async function waitForChat(request: WaitRequest): Promise<WaitOutput> {
  const { requestId, after } = request.call.input;
  if (requestId === undefined || after !== undefined) {
    throw argumentMismatchError(
      "A chat is waited on by the requestId orca_agent_send returned for it, without `after`.",
    );
  }
  const answer = await callAgentWait(request, requestId);
  const sessionId = answer.orcaSessionId ?? undefined;
  if (sessionId !== undefined && sessionId !== request.resolved.selectors.orcaSessionId) {
    throw argumentMismatchError(
      "That requestId belongs to another agent; pass the agent it was sent to.",
    );
  }
  return { ...waitIdentity(request, "chat"), requestId, ...toVerdictFields(answer) };
}

/** Runs `agent wait` for what is left of the deadline, with the CLI's own grace on top. */
async function callAgentWait(request: WaitRequest, requestId: string): Promise<AgentWaitAnswer> {
  const seconds = Math.max(
    MIN_WAIT_SECONDS,
    Math.floor(request.deadline.remainingMs() / MS_PER_SECOND),
  );
  const outcome = await callGated(request.call.caller, {
    target: request.target,
    operation: AGENT_WAIT_OPERATION,
    input: { flags: { "request-id": requestId, timeout: String(seconds) } },
    timeoutMs: seconds * MS_PER_SECOND + AGENT_WAIT_CALL_GRACE_MS,
  });
  if (outcome.status !== "succeeded") {
    throw toolErrorFromRefusal(outcome);
  }
  return outcome.answer;
}

/** Orca's verdict as result fields. */
function toVerdictFields(answer: AgentWaitAnswer): Omit<WaitOutput, "target" | "agent" | "kind"> {
  if (answer.status === "done") {
    const outcome = answer.outcome;
    return {
      status: "done",
      ...(outcome !== undefined && TURN_OUTCOMES.has(outcome)
        ? { outcome: outcome as WaitOutput["outcome"] }
        : {}),
      ...(answer.turn === undefined ? {} : { turn: toKeyword(answer.turn) }),
    };
  }
  if (answer.status === "timed_out") {
    return toTimedOutFields(answer);
  }
  if (REASON_STATUSES.has(answer.status)) {
    const status = answer.status as WaitOutput["status"];
    return { status, reason: toKeyword(answer.reason ?? null) };
  }
  throw new ToolError({
    code: "unexpected_answer",
    message: "Orca answered the wait with a status this server does not know.",
    retryable: false,
  });
}

/** A timed-out verdict: `blocked` when Orca says what the turn waits on. */
function toTimedOutFields(answer: AgentWaitAnswer): Omit<WaitOutput, "target" | "agent" | "kind"> {
  const stage = answer.stage === undefined ? {} : { stage: toKeyword(answer.stage) };
  const blockedOn = answer.blockedOn;
  if (blockedOn !== undefined && CHAT_BLOCKED_ON.has(blockedOn)) {
    return { status: "blocked", blockedOn: blockedOn as WaitOutput["blockedOn"], ...stage };
  }
  return { status: "timed_out", ...stage };
}
