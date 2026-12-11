/**
 * `orca agent wait`: waits for the turn that took one `agent send` message to end. A curated
 * operation (see the developer note at the top of `curated-operation.ts`); `orca_agent_wait` calls
 * it for a chat. It sends nothing.
 *
 * The request id is passed as the `--request-id` flag, which is how the CLI reads its positional
 * (`getRequiredStringFlag(flags, 'request-id')` in `src/cli/agents/agent-send-wait.ts`). Orca
 * exits 2 when the wait times out; the backend reads the envelope's `ok`, not the exit code, so
 * a timed-out wait is a success whose `status` is `timed_out`.
 *
 * Orca reference (pinned commit): `AgentWaitResult` and `AgentWaitVerdict` in
 * `src/shared/agent-conversations/agent-conversation-contracts.ts`. Every field is read as a plain
 * string, so a verdict word a newer Orca adds is kept and judged by the tool, not refused here.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation } from "../../curated-operation.js";
import { REQUEST_ID_PATTERN } from "../flag-patterns.js";

/** The longest wait Orca takes, in seconds (`AGENT_WAIT_MAX_MS`, pinned commit). */
export const MAX_AGENT_WAIT_SECONDS = 600;

/**
 * How much longer than its own `--timeout` the CLI may take: it waits ten seconds past the
 * timeout for the host's answer (`AGENT_WAIT_CLIENT_GRACE_MS` in `agent-send-wait.ts`), plus the
 * time to start the CLI and connect.
 */
export const AGENT_WAIT_CALL_GRACE_MS = 15_000;

/** The part of `agent wait --json` the tools read. */
export const AgentWaitAnswerSchema = z.object({
  requestId: z.string(),
  /** The chat the message went to; absent when the host no longer keeps the receipt. */
  orcaSessionId: z.string().nullable().optional(),
  /** `done`, `timed_out`, `unproven`, `fenced` or `refused` at the pinned release. */
  status: z.string(),
  /** For `done`: `own`, or `shared` when the message joined a turn another message opened. */
  turn: z.string().optional(),
  /** For `done`: `success`, `failure` or `cancellation`. */
  outcome: z.string().optional(),
  /** For `timed_out`: `queued`, `submitted` or `turn_running`. */
  stage: z.string().optional(),
  /** For `timed_out`: `question` or `permission` when the turn waits for a person. */
  blockedOn: z.string().optional(),
  /** For `unproven`, `fenced` and `refused`: Orca's reason word. */
  reason: z.string().optional(),
});

/** A parsed `agent wait` answer. */
export type AgentWaitAnswer = z.infer<typeof AgentWaitAnswerSchema>;

/** `agent wait --request-id=<id> --timeout=<seconds>`. */
export const AGENT_WAIT_OPERATION: CuratedOperation<AgentWaitAnswer> = {
  address: parseOperationAddress("cli:agent wait"),
  positionals: [],
  flags: {
    "request-id": { kind: "value", pattern: REQUEST_ID_PATTERN },
    timeout: { kind: "value", pattern: /[1-9][0-9]{0,2}/ },
  },
  answer: AgentWaitAnswerSchema,
};
