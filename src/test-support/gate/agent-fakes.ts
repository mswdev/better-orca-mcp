/**
 * TEST SUPPORT ONLY: agent inventories and recorded Orca answers for the tests of the tools that
 * act on agents, built from the answers recorded in the integration harness, and the real policy
 * gate at a tier over a recording fake backend, for the tier matrix.
 */
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type { BackendRequest } from "../../backend/request.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import type { AuditEvent } from "../../policy/audit-event.js";
import { createPolicyConfig } from "../../policy/engine/policy-config.js";
import { AuditedPolicyGate } from "../../policy/engine/policy-gate.js";
import type { Tier } from "../../policy/tier.js";
import { Deadline, type PollTiming } from "../../tools/_shared/deadline.js";
import {
  agentListAnswer,
  RECORDED_EPOCH_MS,
  recordedAgentRows,
  recordedPsAgentRow,
  recordedUuid,
  worktreePsAnswer,
} from "../agents/recorded-answers.js";
import { FakeBackend, type GateAnswer, succeeded } from "./gate-fakes.js";

/** One row, as Orca sends it. */
type Row = Record<string, unknown>;

const [TERMINAL_ROW = {}] = recordedAgentRows("agent-list-terminal") as Row[];
const [CHAT_ROW = {}] = recordedAgentRows("agent-list-chat") as Row[];

/** The recorded terminal agent's Orca session id. */
export const TERMINAL_SESSION_ID = String(TERMINAL_ROW.orcaSessionId);
/** The recorded terminal agent's handle. */
export const TERMINAL_HANDLE = `term_${recordedUuid(8)}`;
/** The chat's Orca session id: not the recorded one, which equals the terminal agent's placeholder. */
export const CHAT_SESSION_ID = recordedUuid(50);
/** The recorded terminal agent's reference once Orca has named it. */
export const TERMINAL_REFERENCE = `s.${TERMINAL_SESSION_ID}`;
/** The recorded terminal agent's reference before Orca names it. */
export const UNNAMED_TERMINAL_REFERENCE = `t.${TERMINAL_HANDLE}`;
/** The recorded chat's reference. */
export const CHAT_REFERENCE = `s.${CHAT_SESSION_ID}`;
/** The recorded terminal agent's worktree. */
export const TERMINAL_WORKTREE_ID = String(TERMINAL_ROW.worktreeId);

/** How a terminal agent looks in the inventory. */
export interface TerminalAgentLook {
  /** Orca has named it; true by default. */
  readonly named?: boolean;
  /** Orca's state word: `working`, `waiting`, `blocked` or `done` (the default). */
  readonly orcaState?: string;
  /** The kind its terminal status reports when blocked: `permission`, `question` or `auth`. */
  readonly programKind?: string;
  /** Its terminal's process is connected; true by default. */
  readonly live?: boolean;
  /** The main agent's turn outcome, when Orca reports one. */
  readonly outcome?: string;
  /** When its state began. */
  readonly stateStartedAt?: number;
  /** Its terminal handle; the recorded one by default. */
  readonly handle?: string;
}

/** One agent's rows in both listings. */
export interface AgentRows {
  readonly list: Row;
  readonly ps?: Row;
}

/**
 * A terminal agent's rows.
 *
 * @param look - How it looks.
 * @returns Its `agent list` and `worktree ps` rows.
 */
export function terminalAgent(look: TerminalAgentLook = {}): AgentRows {
  const orcaSessionId = look.named === false ? null : TERMINAL_SESSION_ID;
  const state = look.orcaState ?? "done";
  const programStatus =
    look.programKind === undefined
      ? { state: "idle" }
      : { state: "blocked", kind: look.programKind };
  const ps = {
    ...recordedPsAgentRow(),
    paneKey: TERMINAL_ROW.paneKey,
    address: look.handle ?? TERMINAL_HANDLE,
    orcaSessionId,
    state,
    hasLivePty: look.live ?? true,
    programStatus,
    mainAgent: { state, ...(look.outcome === undefined ? {} : { outcome: look.outcome }) },
    stateStartedAt: look.stateStartedAt ?? RECORDED_EPOCH_MS,
  };
  return { list: { ...TERMINAL_ROW, orcaSessionId, state }, ps };
}

/**
 * A chat's row.
 *
 * @param orcaState - Orca's state word; `done` by default.
 * @returns Its `agent list` row.
 */
export function chatAgent(orcaState = "done"): AgentRows {
  return { list: { ...CHAT_ROW, orcaSessionId: CHAT_SESSION_ID, state: orcaState } };
}

/**
 * Gate answers for an inventory of agents.
 *
 * @param agents - Each agent's rows.
 * @returns Answers for `agent list` and `worktree ps`.
 */
export function inventoryAnswers(agents: readonly AgentRows[]): Record<string, GateAnswer> {
  const list = agents.map((agent) => agent.list);
  const ps = agents.flatMap((agent) => (agent.ps === undefined ? [] : [agent.ps]));
  return {
    "agent list": (call) => succeeded(call, agentListAnswer(list)),
    "worktree ps": (call) => succeeded(call, worktreePsAnswer(ps)),
  };
}

/**
 * A fake backend answering each command by its path; any other command fails the call.
 *
 * @param answers - The `data` of each command's result, or a function of the request.
 * @returns The backend; its `requests` holds every call.
 */
export function backendByOperation(answers: Readonly<Record<string, unknown>>): FakeBackend {
  return new FakeBackend((request: BackendRequest) => {
    const answer = answers[request.operation.name];
    if (answer === undefined) {
      throw new Error(`unexpected call: ${request.operation.name}`);
    }
    // A fresh copy per call, as a real backend parses a fresh answer each time.
    return typeof answer === "function" ? answer(request) : structuredClone(answer);
  });
}

/**
 * The inventory as backend answers.
 *
 * @param agents - Each agent's rows.
 * @returns The `data` of `agent list` and `worktree ps`.
 */
export function inventoryData(agents: readonly AgentRows[]): Record<string, unknown> {
  const list = agents.map((agent) => agent.list);
  const ps = agents.flatMap((agent) => (agent.ps === undefined ? [] : [agent.ps]));
  return { "agent list": agentListAnswer(list), "worktree ps": worktreePsAnswer(ps) };
}

/**
 * The real policy gate at a tier, over a fake backend, with no allow-list or deny patterns.
 *
 * @param tier - The server's tier.
 * @param backend - The backend every allowed call reaches.
 * @param events - Receives every audit event the gate records; a fresh list by default.
 * @returns The gate.
 */
export function realGateAt(
  tier: Tier,
  backend: FakeBackend,
  events: AuditEvent[] = [],
): AuditedPolicyGate {
  return new AuditedPolicyGate({
    turns: new AnswerTurns(),
    lookup: getClassificationLookup(),
    config: createPolicyConfig({
      ORCA_MCP_TIER: tier,
      ORCA_MCP_TARGETS: undefined,
      ORCA_MCP_DENY: undefined,
    }),
    router: backend,
    audit: {
      record: async (event) => {
        events.push(event);
      },
    },
  });
}

/** A fake clock and timer: a pause only moves the clock, and each pause is recorded. */
export class FakeTime {
  /** The clock, in milliseconds. */
  now = 0;
  /** Every pause asked for, in order. */
  readonly sleeps: number[] = [];
  /** The timing to give a tool. */
  readonly timing: PollTiming = {
    startDeadline: (durationMs) => new Deadline(durationMs, () => this.now),
    sleep: async (milliseconds) => {
      this.sleeps.push(milliseconds);
      this.now += milliseconds;
    },
  };
}
