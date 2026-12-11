/**
 * TEST SUPPORT ONLY: a fake policy gate that answers the agent tools' Orca calls (`agent list`,
 * `worktree ps`, `agent read`, `terminal read`, `search`) from recorded answers, per target.
 */
import type { PolicyCall } from "../../policy/gate.js";
import {
  agentListAnswer,
  loadRecordedResult,
  recordedAgentRows,
  recordedPsAgentRow,
  worktreePsAnswer,
} from "../agents/recorded-answers.js";
import { FakePolicyGate, type GateAnswer, succeeded } from "./gate-fakes.js";

/** Rows the agent tools read, as tests change them. */
type Rows = Record<string, unknown>[];

/** What a target answers; each part falls back to a recorded answer. */
export interface AgentTargetAnswers {
  /** `agent list` rows. */
  readonly agents?: Rows;
  /** `worktree ps` agent rows. */
  readonly psAgents?: Rows;
  /** Answers by command path, replacing the default for that command. */
  readonly overrides?: Readonly<Record<string, GateAnswer>>;
}

/** The recorded terminal agent row of `agent list`. */
export const RECORDED_TERMINAL_ROW: Record<string, unknown> = recordedAgentRows(
  "agent-list-terminal",
)[0] as Record<string, unknown>;

/**
 * The recorded `worktree ps` row moved to the recorded terminal row's pane and session, so the
 * two join: a named terminal agent in a live terminal.
 *
 * @param change - Fields to change.
 * @returns The row.
 */
export function matchingPsRow(change: Record<string, unknown> = {}): Record<string, unknown> {
  const { paneKey, orcaSessionId } = RECORDED_TERMINAL_ROW;
  return { ...recordedPsAgentRow(), paneKey, orcaSessionId, ...change };
}

/** The recorded answers each command gets by default. */
function defaultAnswer(call: PolicyCall, answers: AgentTargetAnswers): unknown {
  switch (call.operation.name) {
    case "agent list":
      return agentListAnswer(answers.agents ?? [RECORDED_TERMINAL_ROW]);
    case "worktree ps":
      return worktreePsAnswer(answers.psAgents ?? [matchingPsRow()]);
    case "agent read":
      return loadRecordedResult("agent-read-chat-failed");
    case "terminal read":
      return {
        terminal: {
          status: "running",
          tail: ["$ stub", "ready"],
          truncated: false,
          source: "screen",
        },
      };
    default:
      return loadRecordedResult("search-first-page");
  }
}

/**
 * A gate answering each target from its answers; a target with none gets the defaults.
 *
 * @param byTarget - Answers by target name.
 * @returns The gate; its `calls` records every call.
 */
export function agentGate(
  byTarget: Readonly<Record<string, AgentTargetAnswers>> = {},
): FakePolicyGate {
  return new FakePolicyGate((call) => {
    const answers = byTarget[call.target.name] ?? {};
    const override = answers.overrides?.[call.operation.name];
    return override === undefined ? succeeded(call, defaultAnswer(call, answers)) : override(call);
  });
}
