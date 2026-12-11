import { describe, expect, it } from "vitest";
import {
  loadRecordedResult,
  RECORDED_EPOCH_MS,
  recordedPsAgentRow,
  recordedUuid,
} from "../../../test-support/agents/recorded-answers.js";
import { loadAnswerFixture, WORKTREE_PS_FIXTURE } from "../../../test-support/gate/gate-fakes.js";
import { buildCliArgs } from "../curated-operation.js";
import {
  isWorktreeListingComplete,
  WORKTREE_AGENTS_OPERATION,
  WORKTREE_PS_OPERATION,
  WORKTREE_PS_READ_LIMIT,
  WorktreeAgentDetailsSchema,
  WorktreeAgentsAnswerSchema,
  type WorktreePsAnswer,
  WorktreePsAnswerSchema,
} from "./worktree-ps.js";

/** The recorded answer, parsed. */
function recordedAnswer(): WorktreePsAnswer {
  return WorktreePsAnswerSchema.parse(loadAnswerFixture(WORKTREE_PS_FIXTURE));
}

describe("the worktree ps answer schema", () => {
  it("reads the recorded answer", () => {
    const answer = recordedAnswer();

    expect(
      answer.worktrees.map((row) => [row.displayName, row.status, row.isMainWorktree]),
    ).toEqual([
      ["probe-wt", "active", false],
      ["main", "inactive", true],
    ]);
    expect(answer.totalCount).toBe(2);
  });

  it("drops every field it does not name, including the CLI's environment and address annotations", () => {
    const [row] = recordedAnswer().worktrees;

    expect(row).not.toHaveProperty("environment");
    expect(row).not.toHaveProperty("address");
    expect(row).not.toHaveProperty("preview");
  });

  it("reads agent rows with only their kind, state and clock", () => {
    const recorded = loadAnswerFixture(WORKTREE_PS_FIXTURE) as {
      worktrees: Record<string, unknown>[];
    };
    const agent = {
      paneKey: "tab-1:0",
      agentType: "claude",
      state: "working",
      prompt: "secret plan",
      lastAssistantMessage: "done",
      updatedAt: 1,
    };
    const worktrees = recorded.worktrees.map((row) => ({ ...row, agents: [agent] }));

    const answer = WorktreePsAnswerSchema.parse({ ...recorded, worktrees });

    expect(answer.worktrees[0]?.agents).toEqual([
      { agentType: "claude", state: "working", updatedAt: 1 },
    ]);
  });

  it("refuses a row without its status", () => {
    const recorded = loadAnswerFixture(WORKTREE_PS_FIXTURE) as {
      worktrees: Record<string, unknown>[];
    };
    const worktrees = recorded.worktrees.map(({ status: _status, ...row }) => row);

    expect(WorktreePsAnswerSchema.safeParse({ ...recorded, worktrees }).success).toBe(false);
  });
});

describe("isWorktreeListingComplete", () => {
  const answer = recordedAnswer();

  it("is complete when Orca did not cut the listing and left no host out", () => {
    expect(isWorktreeListingComplete(answer)).toBe(true);
  });

  it("is incomplete when Orca cut the listing", () => {
    expect(isWorktreeListingComplete({ ...answer, truncated: true })).toBe(false);
  });

  it("is incomplete when the host does not report its scope", () => {
    const { hostScope: _scope, ...withoutScope } = answer;

    expect(isWorktreeListingComplete(withoutScope)).toBe(false);
  });

  it("is incomplete when an SSH host was left out, complete when only another runtime was", () => {
    const scope = (omittedHostIds: string[]) => ({
      ...answer,
      hostScope: { hostIds: ["local"], omittedHostIds },
    });

    expect(isWorktreeListingComplete(scope(["ssh:build-box"]))).toBe(false);
    expect(isWorktreeListingComplete(scope(["runtime:other"]))).toBe(true);
  });
});

describe("WORKTREE_PS_OPERATION", () => {
  it("takes the read limit", () => {
    const args = buildCliArgs(WORKTREE_PS_OPERATION, {
      flags: { limit: String(WORKTREE_PS_READ_LIMIT) },
    });

    expect(args.flags).toEqual({ limit: "1000" });
  });

  it.each(["since", "agent-wait", "repo"])("refuses --%s", (flag) => {
    expect(() => buildCliArgs(WORKTREE_PS_OPERATION, { flags: { [flag]: "1" } })).toThrow(
      "A flag is not allowed for this operation.",
    );
  });
});

describe("the worktree ps agent details", () => {
  it("reads the recorded answer with its agent rows unparsed", () => {
    const answer = WorktreeAgentsAnswerSchema.parse(loadRecordedResult("worktree-ps-terminal"));

    expect(answer.worktrees.map((worktree) => worktree.agents.length)).toEqual([1, 0]);
    expect(isWorktreeListingComplete(answer)).toBe(true);
  });

  it("reads a terminal agent's pane, handle, liveness, terminal status and clock", () => {
    const details = WorktreeAgentDetailsSchema.parse(recordedPsAgentRow());

    expect(details).toEqual({
      paneKey: `${recordedUuid(6)}:${recordedUuid(7)}`,
      address: `term_${recordedUuid(8)}`,
      orcaSessionId: recordedUuid(9),
      hasLivePty: true,
      programStatus: { state: "idle" },
      mainAgent: {},
      stateStartedAt: RECORDED_EPOCH_MS,
    });
  });

  it("reads a row from an older host that sends only the pane", () => {
    expect(WorktreeAgentDetailsSchema.parse({ paneKey: "tab:1" })).toEqual({ paneKey: "tab:1" });
  });

  it("is worktree ps with the same flag rules", () => {
    expect(WORKTREE_AGENTS_OPERATION.address).toEqual(WORKTREE_PS_OPERATION.address);
    expect(buildCliArgs(WORKTREE_AGENTS_OPERATION, { flags: { limit: "1000" } })).toEqual({
      kind: "cli",
      positionals: [],
      flags: { limit: "1000" },
    });
    expect(() => buildCliArgs(WORKTREE_AGENTS_OPERATION, { flags: { since: "1h" } })).toThrow();
  });
});
