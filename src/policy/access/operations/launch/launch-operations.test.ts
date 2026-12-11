import { describe, expect, it } from "vitest";
import { loadRecordedResult } from "../../../../test-support/agents/recorded-answers.js";
import { buildCliArgs, CuratedArgumentError } from "../../curated-operation.js";
import {
  AGENT_LAUNCH_OPERATION,
  LaunchSchema,
  WORKTREE_CREATE_OPERATION,
  WorktreeCreateAnswerSchema,
} from "./agent-launch.js";
import {
  AGENT_INSTALLED_OPERATION,
  AGENT_MODELS_OPERATION,
  AgentInstalledAnswerSchema,
  AgentModelsAnswerSchema,
  REPO_LIST_OPERATION,
  RepoListAnswerSchema,
} from "./launch-checks.js";

const REPO_ID = "00000000-0000-4000-8000-0000000000a1";
const WORKTREE = `id:${REPO_ID}::/path/to/data/wt`;

describe("worktree create with an agent", () => {
  const flags = {
    repo: `id:${REPO_ID}`,
    name: "fix-login",
    setup: "skip",
    "no-parent": true as const,
    agent: "claude",
    surface: "terminal",
    prompt: "first line\nsecond line",
  };

  it("passes the repository by id, an explicit setup choice and no parent", () => {
    expect(buildCliArgs(WORKTREE_CREATE_OPERATION, { flags }).flags).toEqual(flags);
  });

  it.each([
    ["a repository by path", { repo: "path:/path/to/data" }],
    ["the setup left to the repository", { setup: "ask" }],
    ["another surface", { surface: "browser" }],
    ["a host", { host: "ssh:one" }],
    ["setup hooks", { "run-hooks": true as const }],
    ["a base branch", { "base-branch": "main" }],
  ])("refuses %s", (_name, change) => {
    expect(() =>
      buildCliArgs(WORKTREE_CREATE_OPERATION, { flags: { ...flags, ...change } }),
    ).toThrow(CuratedArgumentError);
  });

  it.each(["worktree-create-agent-terminal", "worktree-create-agent-chat"])(
    "reads the recorded answer %s",
    (name) => {
      const answer = WorktreeCreateAnswerSchema.parse(loadRecordedResult(name));

      expect(answer.launch.receipt?.reason).toBe("requested");
    },
  );
});

describe("agent launch", () => {
  it("passes the worktree by id", () => {
    const flags = { worktree: WORKTREE, agent: "claude", surface: "chat", model: "sonnet" };

    expect(buildCliArgs(AGENT_LAUNCH_OPERATION, { flags }).flags).toEqual(flags);
  });

  it("refuses a worktree by path", () => {
    expect(() =>
      buildCliArgs(AGENT_LAUNCH_OPERATION, {
        flags: { worktree: "path:/path/to/data", agent: "claude" },
      }),
    ).toThrow(CuratedArgumentError);
  });

  it.each(["agent-launch-terminal", "agent-launch-chat"])(
    "reads the recorded answer %s",
    (name) => {
      expect(LaunchSchema.parse(loadRecordedResult(name)).worktreeId).toContain("::");
    },
  );
});

describe("the checks before a launch", () => {
  it("lists repositories, installed agents and models with no flags but the agent and worktree", () => {
    expect(buildCliArgs(REPO_LIST_OPERATION, {}).flags).toEqual({});
    expect(buildCliArgs(AGENT_INSTALLED_OPERATION, {}).flags).toEqual({});
    expect(
      buildCliArgs(AGENT_MODELS_OPERATION, { flags: { agent: "claude", worktree: WORKTREE } })
        .flags,
    ).toEqual({ agent: "claude", worktree: WORKTREE });
  });

  it("reads the recorded answers", () => {
    const repos = RepoListAnswerSchema.parse(loadRecordedResult("repo-list"));
    const installed = AgentInstalledAnswerSchema.parse(loadRecordedResult("agent-installed"));
    const models = AgentModelsAnswerSchema.parse(loadRecordedResult("agent-models"));

    expect(repos.repos[0]?.displayName).toBe("project");
    expect(installed.agents.map((agent) => agent.id)).toEqual(["claude"]);
    expect(models.models[0]).toMatchObject({ id: "sonnet", effortsKnown: false });
  });
});
