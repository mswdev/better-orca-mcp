import { isOrcaSessionId, isTerminalHandle } from "../operations/orca-identifiers.js";

/**
 * The one way a caller names an agent: a `target` and an opaque `agent` reference copied from
 * `orca_agent_list`. A reference has two forms:
 *
 * - `s.<Orca session id>` for every agent Orca has named (every chat, and a terminal agent once
 *   it has reported to Orca). The id is the conversation's, so it survives a terminal restart and
 *   follows a chat across `/clear`.
 * - `t.<terminal handle>` for a terminal agent Orca has not named yet. Orca refuses terminal
 *   handles in its agent commands, and a handle changes when the terminal restarts, so a restarted
 *   terminal is never mistaken for the agent that was listed.
 *
 * A reference is never passed to Orca. It is checked against its strict shape, then matched
 * exactly against a fresh inventory of the target (`resolveAgent`), and only the matching row's
 * own ids reach Orca. A reference matches only while the agent's row would still be given that
 * reference: once Orca names a terminal agent, its `t.` reference no longer matches, and the
 * caller lists again.
 */

/** The longest reference accepted: a prefix and the longest id either form allows. */
export const MAX_AGENT_REFERENCE_LENGTH = 160;

/** The prefix of a reference by Orca session id. */
const SESSION_PREFIX = "s.";
/** The prefix of a reference by terminal handle. */
const TERMINAL_PREFIX = "t.";

/** A parsed reference. */
export type AgentReference =
  | { readonly form: "session"; readonly orcaSessionId: string }
  | { readonly form: "terminal"; readonly terminalHandle: string };

/**
 * The reference string for an agent.
 *
 * @param reference - The agent's Orca session id or terminal handle, from Orca's answer.
 * @returns The string a caller copies.
 * @example formatAgentReference({ form: "session", orcaSessionId: "0000aaaa-…" }) // "s.0000aaaa-…"
 */
export function formatAgentReference(reference: AgentReference): string {
  return reference.form === "session"
    ? `${SESSION_PREFIX}${reference.orcaSessionId}`
    : `${TERMINAL_PREFIX}${reference.terminalHandle}`;
}

/**
 * Reads a reference a caller sent. Anything that is not exactly one of the two forms is refused:
 * a flag, a selector prefix of Orca's (`orca_session_id:`, `id:`, `path:`, `term_` alone, ...),
 * whitespace, or any other character.
 *
 * @param value - The reference as the caller sent it.
 * @returns The parsed reference, or `undefined` when it is not one this server gives out.
 */
export function parseAgentReference(value: string): AgentReference | undefined {
  if (value.length > MAX_AGENT_REFERENCE_LENGTH) {
    return undefined;
  }
  const orcaSessionId = withoutPrefix(value, SESSION_PREFIX);
  if (orcaSessionId !== undefined && isOrcaSessionId(orcaSessionId)) {
    return { form: "session", orcaSessionId };
  }
  const terminalHandle = withoutPrefix(value, TERMINAL_PREFIX);
  if (terminalHandle !== undefined && isTerminalHandle(terminalHandle)) {
    return { form: "terminal", terminalHandle };
  }
  return undefined;
}

/** The rest of a value after a prefix, or `undefined` when it does not start with it. */
function withoutPrefix(value: string, prefix: string): string | undefined {
  return value.startsWith(prefix) ? value.slice(prefix.length) : undefined;
}
