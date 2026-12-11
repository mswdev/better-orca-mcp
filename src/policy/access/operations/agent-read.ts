/**
 * `orca agent read`: what an agent said, newest last, from its conversation: a chat's own history
 * or a terminal agent's transcript. A curated operation (see the developer note at the top of
 * `curated-operation.ts`).
 *
 * The id is passed as `--id`, never positionally, and only in the strict shape of an Orca session
 * id; it always comes from `resolveAgent`, never from a caller.
 *
 * Orca reference (pinned commit): the `agent read` handler in
 * `src/cli/agents/agent-conversations.ts`, its spec in `src/cli/specs/agent-conversations.ts`
 * (`allowedFlags: id, limit`), and `AgentReadResult`, `AgentReadEntry` and
 * `AGENT_READ_MAX_LIMIT` in `src/shared/agent-conversations/agent-conversation-contracts.ts`.
 */

import { z } from "zod";
import { parseOperationAddress } from "../../../catalog/operation.js";
import type { CuratedOperation } from "../curated-operation.js";
import { ORCA_SESSION_ID_PATTERN } from "./orca-identifiers.js";

/** The most entries one `agent read` returns: Orca's `AGENT_READ_MAX_LIMIT`. */
export const AGENT_READ_MAX_LIMIT = 100;
/** The entries Orca returns when no limit is given: its `AGENT_READ_DEFAULT_LIMIT`. */
export const AGENT_READ_DEFAULT_LIMIT = 20;

/** A whole number from 1 to {@link AGENT_READ_MAX_LIMIT}. */
const LIMIT_PATTERN = /^(?:[1-9]|[1-9][0-9]|100)$/;

/** A tool call a message made, or a tool entry. */
const ToolSchema = z.object({ name: z.string(), state: z.string().optional() });

/** Every entry may say `shortened`: Orca cut its text to fit one reply. */
const Shortened = { shortened: z.literal(true).optional() };

/**
 * One conversation entry. Entries are read one at a time, so an entry kind a newer Orca adds is
 * counted as unreadable instead of failing the read.
 */
export const AgentReadEntrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("message"),
    role: z.string(),
    text: z.string(),
    tools: z.array(ToolSchema).optional(),
    ...Shortened,
  }),
  z.object({ kind: z.literal("tool"), ...ToolSchema.shape, ...Shortened }),
  z.object({
    kind: z.enum(["approval", "question"]),
    text: z.string(),
    pending: z.boolean(),
    ...Shortened,
  }),
  /** The row Orca adds for a turn that failed or was cut short. */
  z.object({ kind: z.literal("error"), text: z.string(), ...Shortened }),
]);

/** One parsed conversation entry. */
export type AgentReadEntry = z.infer<typeof AgentReadEntrySchema>;

/** The part of `agent read --json` the tools read; entries are parsed one by one. */
export const AgentReadAnswerSchema = z.object({
  orcaSessionId: z.string(),
  /** `chat` or `terminal`. */
  kind: z.string(),
  /** `chat`: the chat's own history; `transcript`: a terminal agent's transcript file. */
  source: z.string(),
  /** The latest turn as this history records it; absent means unknown, never done. */
  state: z.string().optional(),
  entries: z.array(z.unknown()),
  /** Conversation content was left out, or an entry was shortened. */
  limited: z.boolean(),
});

/** A parsed `agent read` answer. */
export type AgentReadAnswer = z.infer<typeof AgentReadAnswerSchema>;

/** `agent read --id=<Orca session id> [--limit=<1-100>]`. */
export const AGENT_READ_OPERATION: CuratedOperation<AgentReadAnswer> = {
  address: parseOperationAddress("cli:agent read"),
  positionals: [],
  flags: {
    id: { kind: "value", pattern: ORCA_SESSION_ID_PATTERN },
    limit: { kind: "value", pattern: LIMIT_PATTERN },
  },
  answer: AgentReadAnswerSchema,
};
