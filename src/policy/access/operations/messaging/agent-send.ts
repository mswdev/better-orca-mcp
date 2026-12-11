/**
 * `orca agent send`: one message into a chat agent, by its Orca session id. A curated operation
 * (see the developer note at the top of `curated-operation.ts`); `orca_agent_send` calls it for a
 * chat. Terminal agents are refused by Orca (`agent_terminal_unsupported`), so the tool never
 * sends one here.
 *
 * Both arguments are passed as flags, never as positionals: the CLI reads the `id` and `text`
 * positionals from the flags of the same names (`positionalArgs` in
 * `src/cli/specs/agent-conversations.ts`; `getRequiredStringFlag(flags, 'text')` in
 * `src/cli/agents/agent-send-wait.ts`), so text that starts with `--` stays text.
 * `--now` (steer the running turn) and `--retry-request` are not allowed.
 *
 * Orca reference (pinned commit): `AgentSendResult` and `AgentSendReceipt` in
 * `src/shared/agent-conversations/agent-conversation-contracts.ts`. A `refused` result is turned
 * into an error by the CLI (`agent send` handler), so a success here is always `accepted`.
 */
import { z } from "zod";
import { parseOperationAddress } from "../../../../catalog/operation.js";
import type { CuratedOperation } from "../../curated-operation.js";
import { FREE_TEXT_PATTERN, REQUEST_ID_PATTERN, wholeValuePattern } from "../flag-patterns.js";
import { ORCA_SESSION_ID_PATTERN } from "../orca-identifiers.js";

/** What Orca kept to judge the send by: only what the tools read. */
const ReceiptSchema = z.object({
  orcaSessionId: z.string(),
  /** The id `agent wait` takes: a UUID, or the answer is not read. */
  requestId: z.string().regex(wholeValuePattern(REQUEST_ID_PATTERN)),
  /** `admitted_queued` behind a busy turn, or `admitted_submitted` to the agent. */
  delivery: z.string(),
});

/** The part of `agent send --json` the tools read. */
export const AgentSendAnswerSchema = z.object({
  /** `accepted` at the pinned release. */
  status: z.string(),
  receipt: ReceiptSchema,
});

/** A parsed `agent send` answer. */
export type AgentSendAnswer = z.infer<typeof AgentSendAnswerSchema>;

/** `agent send --id=<session> --text=<message>`. */
export const AGENT_SEND_OPERATION: CuratedOperation<AgentSendAnswer> = {
  address: parseOperationAddress("cli:agent send"),
  positionals: [],
  flags: {
    id: { kind: "value", pattern: ORCA_SESSION_ID_PATTERN },
    text: { kind: "value", pattern: FREE_TEXT_PATTERN },
  },
  answer: AgentSendAnswerSchema,
};
