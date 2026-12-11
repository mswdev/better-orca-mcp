/**
 * The strict shapes of the Orca ids curated operations pass as arguments. An id passed to Orca
 * always comes from Orca's own answer (the agent inventory), never from a caller, and must still
 * match its shape whole before it is used.
 */

/**
 * An Orca session id: Orca's own rule (`[A-Za-z0-9_-]{8,128}`, never a terminal handle), made
 * stricter. It starts with a letter or digit, so it can never read as a flag, and it holds no
 * `:`, so it can never carry a selector prefix (`orca_session_id:`, `id:`, `path:`, ...) or a
 * copied tab block. Real ids are UUIDs, or `<agent>_<uuid>` for older ones.
 *
 * Orca reference (pinned commit): `isAgentSessionId` in
 * `src/shared/agent-session/identity/agent-session-id.ts` and `isOrcaSessionId` in
 * `src/shared/agent-session/identity/orca-session-address.ts`.
 */
export const ORCA_SESSION_ID_PATTERN = /^(?!term_|structworker_)[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

/**
 * A terminal handle: `term_` and an id. Structured worker handles (`structworker_`) are not
 * terminal agents and are not accepted.
 *
 * Orca reference (pinned commit): `isTerminalHandle` in
 * `src/shared/terminal/terminal-handle-prefix.ts`.
 */
export const TERMINAL_HANDLE_PATTERN = /^term_[A-Za-z0-9_-]{1,128}$/;

/**
 * Whether a value is an Orca session id this server passes to Orca.
 *
 * @param value - A value from Orca's answer.
 * @returns True when the whole value matches {@link ORCA_SESSION_ID_PATTERN}.
 */
export function isOrcaSessionId(value: string): boolean {
  return ORCA_SESSION_ID_PATTERN.test(value);
}

/**
 * Whether a value is a terminal handle this server passes to Orca.
 *
 * @param value - A value from Orca's answer.
 * @returns True when the whole value matches {@link TERMINAL_HANDLE_PATTERN}.
 */
export function isTerminalHandle(value: string): boolean {
  return TERMINAL_HANDLE_PATTERN.test(value);
}
