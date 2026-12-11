/**
 * TEST SUPPORT ONLY: a target's repositories, worktrees and agents, which the fake gate answers
 * `repo list`, `worktree ps`, `agent list`, `agent installed` and `agent models` from, and which a
 * launch can change, for the tests of `orca_work_start`.
 */
import type { PolicyCall, PolicyExecution } from "../../policy/gate.js";
import { loadRecordedResult, recordedUuid } from "../agents/recorded-answers.js";
import { type AgentRows, TERMINAL_HANDLE, terminalAgent } from "./agent-fakes.js";
import { FakePolicyGate, failed, succeeded } from "./gate-fakes.js";

/** One row, as Orca sends it. */
type Row = Record<string, unknown>;

/** The repository's id. */
export const REPO_ID = recordedUuid(60);
/** The repository's name. */
export const REPO_NAME = "project";
/** The folder worktrees are made in. */
const WORKTREE_FOLDER = "/path/to/data/workspaces";

const [RECORDED_WORKTREE_ROW = {}] = (
  loadRecordedResult("worktree-ps-terminal") as { worktrees: Row[] }
).worktrees;
const RECORDED_REPO = (loadRecordedResult("repo-list") as { repos: Row[] }).repos[0] ?? {};

/**
 * A worktree's id in the repository.
 *
 * @param name - The worktree's folder name.
 * @returns Its id.
 */
export function worktreeIdOf(name: string, repoId = REPO_ID): string {
  return `${repoId}::${WORKTREE_FOLDER}/${name}`;
}

/**
 * A worktree's `worktree ps` row, with no agents.
 *
 * @param name - Its folder, branch and title.
 * @param repoId - Its repository; the world's by default.
 * @returns The row.
 */
export function worktreeRow(name: string, repoId = REPO_ID): Row {
  return {
    ...RECORDED_WORKTREE_ROW,
    worktreeId: worktreeIdOf(name, repoId),
    repoId,
    path: `${WORKTREE_FOLDER}/${name}`,
    branch: `refs/heads/${name}`,
    displayName: name,
    agents: [],
  };
}

/**
 * A repository's `repo list` row.
 *
 * @param id - Its id.
 * @param name - Its name.
 * @returns The row.
 */
export function repoRow(id: string, name: string): Row {
  return { ...RECORDED_REPO, id, displayName: name };
}

/**
 * A terminal agent in a worktree.
 *
 * @param worktreeId - The worktree.
 * @param named - Whether Orca has named it; true by default.
 * @returns Its rows.
 */
export function terminalAgentIn(worktreeId: string, named = true): AgentRows {
  const agent = terminalAgent({ named });
  return {
    list: { ...agent.list, worktreeId },
    ...(agent.ps === undefined ? {} : { ps: agent.ps }),
  };
}

/** How one command answers: a result's data, or a whole execution. */
export type WorldAnswer = (call: PolicyCall, world: LaunchWorld) => PolicyExecution;

/** A target's state, and the gate that answers from it. */
export class LaunchWorld {
  repos: Row[] = [repoRow(REPO_ID, REPO_NAME)];
  worktrees: Row[] = [];
  agents: AgentRows[] = [];
  installed: string[] = ["claude"];
  models: Row[] = [{ id: "sonnet", efforts: [], effortsKnown: false }];
  /** `worktree ps` reports a cut-short listing. */
  truncated = false;
  /** Commands that fail with `target_unreachable`, and from which call (0-based) on. */
  readonly failing = new Map<string, number>();
  /** Answers for the launch commands and any other command. */
  readonly handlers = new Map<string, WorldAnswer>();
  readonly gate: FakePolicyGate;
  private readonly counts = new Map<string, number>();

  constructor() {
    this.gate = new FakePolicyGate((call) => this.answer(call));
  }

  /** The command paths the gate executed, in order. */
  commands(): string[] {
    return this.gate.calls.map((call) => call.operation.name);
  }

  /** The flags of the calls to a command, in order. */
  flagsOf(command: string): unknown[] {
    return this.gate.calls
      .filter((call) => call.operation.name === command)
      .map((call) => (call.args.kind === "cli" ? call.args.flags : undefined));
  }

  /** Adds a worktree, as a launch would. */
  addWorktree(name: string): string {
    this.worktrees.push(worktreeRow(name));
    return worktreeIdOf(name);
  }

  private answer(call: PolicyCall): PolicyExecution {
    const command = call.operation.name;
    const count = this.counts.get(command) ?? 0;
    this.counts.set(command, count + 1);
    const failsFrom = this.failing.get(command);
    if (failsFrom !== undefined && count >= failsFrom) {
      return failed("target_unreachable");
    }
    const handler = this.handlers.get(command);
    if (handler !== undefined) {
      return handler(call, this);
    }
    return this.read(call);
  }

  private read(call: PolicyCall): PolicyExecution {
    switch (call.operation.name) {
      case "repo list":
        return succeeded(call, { repos: this.repos });
      case "worktree ps":
        return succeeded(call, this.worktreePs());
      case "agent list":
        return succeeded(call, {
          agents: this.agents.map((agent) => agent.list),
          truncated: false,
        });
      case "agent installed":
        return succeeded(call, { agents: this.installed.map((id) => ({ id })) });
      case "agent models":
        return succeeded(call, { models: this.models });
      default:
        return failed("internal");
    }
  }

  private worktreePs(): Row {
    const psAgents = this.agents.flatMap((agent) => (agent.ps === undefined ? [] : [agent.ps]));
    const holder = {
      ...RECORDED_WORKTREE_ROW,
      worktreeId: worktreeIdOf("holder", recordedUuid(61)),
      agents: psAgents,
    };
    return {
      worktrees: [...this.worktrees, holder],
      totalCount: this.worktrees.length + 1,
      truncated: this.truncated,
      hostScope: { hostIds: ["local"], omittedHostIds: [] },
    };
  }
}

/**
 * Orca's answer to a launch that started a terminal agent.
 *
 * @param worktreeId - The worktree it started in.
 * @returns The `agent launch` answer, which is also `worktree create`'s `launch`.
 */
export function terminalLaunch(worktreeId: string): Row {
  const recorded = loadRecordedResult("agent-launch-terminal") as Row;
  const outcome = { ...(recorded.outcome as Row), handle: TERMINAL_HANDLE };
  return { ...recorded, outcome, worktreeId };
}

/**
 * Orca's answer to a launch that started a chat.
 *
 * @param worktreeId - The worktree it started in.
 * @param sessionId - The chat's session id.
 * @returns The `agent launch` answer.
 */
export function chatLaunch(worktreeId: string, sessionId: string): Row {
  const recorded = loadRecordedResult("agent-launch-chat") as Row;
  const outcome = { ...(recorded.outcome as Row), sessionId };
  return { ...recorded, outcome, worktreeId };
}

/**
 * Orca's answer to `worktree create` with an agent.
 *
 * @param name - The worktree's name.
 * @param launch - The launch's answer.
 * @returns The answer.
 */
export function createAnswer(name: string, launch: Row): Row {
  return {
    worktree: { id: worktreeIdOf(name), branch: `refs/heads/${name}`, displayName: name },
    launch,
  };
}
