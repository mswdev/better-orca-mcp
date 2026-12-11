/**
 * How the inventory reads Orca's words for an agent's kind and state. Every mapping is closed:
 * a word this server does not know (from a newer Orca, say) becomes `unknown`, which no tool
 * treats as permitting an action.
 *
 * Orca reference (pinned commit): `AGENT_STATUS_STATES` in
 * `src/shared/agent-status/contracts/agent-status-types.ts` (`working`, `blocked`, `waiting`,
 * `done`; "blocked and waiting both mean the agent needs a person", `agent list` notes in
 * `src/cli/specs/agent-conversations.ts`); a chat's lead state in
 * `src/shared/agent-session/view/structured-agent-session-agent-status.ts` (`waiting` when its
 * prompts are only questions, `blocked` otherwise); the terminal's own status kinds
 * (`permission`, `question`, `auth`) in `src/shared/program-status/protocol.ts`.
 */

/** What kind of agent a row is. */
export const AGENT_KINDS = ["chat", "terminal", "unknown"] as const;
/** `chat`: an Orca chat. `terminal`: an agent CLI in a terminal. `unknown`: a kind Orca added later. */
export type AgentKind = (typeof AGENT_KINDS)[number];

/** An agent's state, in this server's words. */
export const AGENT_STATES = ["working", "waiting_for_user", "done", "unknown"] as const;
/**
 * `working`: in a turn. `waiting_for_user`: needs a person (Orca's `blocked` or `waiting`).
 * `done`: its turn ended. `unknown`: a state this server does not know.
 */
export type AgentState = (typeof AGENT_STATES)[number];

/** What an agent waiting for a person waits for, when Orca says. */
export const BLOCKED_ON_VALUES = ["question", "permission", "sign_in"] as const;
/** `question`: it asked something. `permission`: it asks to use a tool. `sign_in`: it needs a sign-in. */
export type BlockedOn = (typeof BLOCKED_ON_VALUES)[number];

/** How an agent's last finished turn ended, when Orca says. */
export const TURN_OUTCOMES = ["success", "failure", "cancellation"] as const;
/** One finished turn's outcome. */
export type TurnOutcome = (typeof TURN_OUTCOMES)[number];

/** Orca's states, in this server's words. */
const STATE_OF_ORCA_STATE: ReadonlyMap<string, AgentState> = new Map([
  ["working", "working"],
  ["blocked", "waiting_for_user"],
  ["waiting", "waiting_for_user"],
  ["done", "done"],
]);

/** What a chat waits for, by Orca's state: a question alone waits, anything else blocks. */
const CHAT_BLOCKED_ON: ReadonlyMap<string, BlockedOn> = new Map([
  ["waiting", "question"],
  ["blocked", "permission"],
]);

/** What a terminal agent waits for, by the kind its own terminal status reports. */
const TERMINAL_BLOCKED_ON: ReadonlyMap<string, BlockedOn> = new Map([
  ["question", "question"],
  ["permission", "permission"],
  ["auth", "sign_in"],
]);

/** The terminal status state that carries a `kind`. */
const PROGRAM_STATUS_BLOCKED = "blocked";

/** What the inventory knows of a row when it judges what the agent waits for. */
export interface BlockedOnEvidence {
  readonly kind: AgentKind;
  /** Orca's state for the row, from `agent list`. */
  readonly orcaState: string;
  /** The terminal's own status, from `worktree ps`, when Orca reported one. */
  readonly programStatus?: { readonly state: string; readonly kind?: string };
}

/**
 * The kind of a row, in this server's words.
 *
 * @param orcaKind - `kind` from `agent list`.
 * @returns `chat`, `terminal`, or `unknown` for any other word.
 */
export function toAgentKind(orcaKind: string): AgentKind {
  return orcaKind === "chat" || orcaKind === "terminal" ? orcaKind : "unknown";
}

/**
 * The state of a row, in this server's words.
 *
 * @param orcaState - `state` from `agent list`.
 * @returns The state, or `unknown` for a word this server does not know.
 */
export function toAgentState(orcaState: string): AgentState {
  return STATE_OF_ORCA_STATE.get(orcaState) ?? "unknown";
}

/**
 * What an agent waiting for a person waits for. A chat says it by its state; a terminal agent's
 * hook state reads `waiting` for both a question and a permission prompt, so only its terminal
 * status (`blocked` with a kind) tells them apart.
 *
 * @param evidence - The row's kind, Orca's state and the terminal status.
 * @returns What it waits for, or `undefined` when it waits for nothing or Orca does not say.
 */
export function toBlockedOn(evidence: BlockedOnEvidence): BlockedOn | undefined {
  if (toAgentState(evidence.orcaState) !== "waiting_for_user") {
    return undefined;
  }
  if (evidence.kind === "chat") {
    return CHAT_BLOCKED_ON.get(evidence.orcaState);
  }
  const status = evidence.programStatus;
  if (evidence.kind !== "terminal" || status?.state !== PROGRAM_STATUS_BLOCKED) {
    return undefined;
  }
  return status.kind === undefined ? undefined : TERMINAL_BLOCKED_ON.get(status.kind);
}

/**
 * How the last turn of an agent whose turn ended went.
 *
 * @param state - The row's state, in this server's words.
 * @param orcaOutcome - The main agent's outcome from `worktree ps`, when Orca reported one.
 * @returns The outcome, or `undefined` while the agent is not done or Orca does not say.
 */
export function toTurnOutcome(
  state: AgentState,
  orcaOutcome: string | undefined,
): TurnOutcome | undefined {
  if (state !== "done" || orcaOutcome === undefined) {
    return undefined;
  }
  return TURN_OUTCOMES.find((outcome) => outcome === orcaOutcome);
}
