import { afterAll, describe, expect, it } from "vitest";
import { recordEnvelope } from "./envelope-recorder.js";
import { onHarness, requireResult, resultOf } from "./harness-client.js";
import {
  closeTerminal,
  harnessRepoId,
  type LaunchResult,
  STUB_AGENT,
  uniqueName,
  worktreeCreateArgs,
} from "./stub-agents.js";
import { rememberWorktree, removeCreatedWorktrees } from "./workspace-cleanup.js";

/** An agent the harness server does not have installed. */
const MISSING_AGENT = "codex";
/** A repo id no server registered: a fixed, obviously fake UUID. */
const UNKNOWN_REPO_ID = "00000000-0000-4000-8000-000000000000";

describe("starting work", () => {
  const handles: string[] = [];

  /** Remembers a launch so its terminal is closed and its worktree removed after the file. */
  function keepLaunch(launch: LaunchResult): void {
    rememberWorktree(launch.worktreeId);
    if (launch.outcome.kind === "terminal") {
      handles.push(launch.outcome.handle);
    }
  }

  afterAll(async () => {
    await Promise.all(handles.map((handle) => closeTerminal(handle)));
    await removeCreatedWorktrees();
  });

  it("lists the repo, the installed stub and its models", async () => {
    const repos = await onHarness(["repo", "list"]);
    const installed = await onHarness<{ agents: Array<{ id: string }> }>(["agent", "installed"]);
    const models = await onHarness(["agent", "models", `--agent=${STUB_AGENT}`]);
    const missing = await onHarness(["agent", "models", `--agent=${MISSING_AGENT}`]);

    recordEnvelope("repo-list", repos);
    recordEnvelope("agent-installed", installed);
    recordEnvelope("agent-models", models);
    recordEnvelope("agent-models-not-installed", missing);
    expect(requireResult(installed).agents.map((agent) => agent.id)).toEqual([STUB_AGENT]);
    expect(requireResult(models)).toMatchObject({ agent: STUB_AGENT, models: [{ id: "sonnet" }] });
    expect(missing.envelope.error?.code).toBe("agent_unconfigured");
  });

  it("creates a worktree with no agent", async () => {
    const args = worktreeCreateArgs(await harnessRepoId(), uniqueName("plain"));

    const created = await onHarness<{ worktree: { id: string } }>(args);

    recordEnvelope("worktree-create-plain", created);
    rememberWorktree(requireResult(created).worktree.id);
  });

  it.each(["terminal", "chat"] as const)(
    "creates a worktree with a %s stub and a prompt",
    async (surface) => {
      const args = worktreeCreateArgs(await harnessRepoId(), uniqueName(`with-${surface}`), {
        surface,
        prompt: `start on the ${surface} surface`,
      });

      const created = await onHarness<{ launch: LaunchResult }>(args);

      recordEnvelope(`worktree-create-agent-${surface}`, created);
      const { launch } = requireResult(created);
      keepLaunch(launch);
      expect(launch.outcome.kind).toBe(surface === "chat" ? "structured" : "terminal");
      expect(launch.receipt.reason).toBe("requested");
      expect(launch.prompt?.outcome).toBeDefined();
    },
  );

  it.each(["terminal", "chat"] as const)(
    "launches a %s stub into an existing worktree",
    async (surface) => {
      const created = await resultOf<{ worktree: { id: string } }>(
        worktreeCreateArgs(await harnessRepoId(), uniqueName(`existing-${surface}`)),
      );
      rememberWorktree(created.worktree.id);
      const worktree = `--worktree=id:${created.worktree.id}`;

      const launched = await onHarness<LaunchResult>([
        "agent",
        "launch",
        `--agent=${STUB_AGENT}`,
        worktree,
        `--surface=${surface}`,
        `--prompt=launched on the ${surface} surface`,
      ]);

      recordEnvelope(`agent-launch-${surface}`, launched);
      keepLaunch(requireResult(launched));
      expect(requireResult(launched).worktreeId).toBe(created.worktree.id);
    },
  );
});

describe("starting work, refused", () => {
  it("refuses a prompt without an agent", async () => {
    const args = [
      ...worktreeCreateArgs(await harnessRepoId(), uniqueName("no-agent")),
      "--prompt=x",
    ];

    const answer = await onHarness(args);

    recordEnvelope("worktree-create-prompt-without-agent", answer);
    expect(answer.envelope.error?.code).toBe("invalid_argument");
  });

  it("refuses a launch into a worktree that does not exist", async () => {
    const answer = await onHarness([
      "agent",
      "launch",
      `--agent=${STUB_AGENT}`,
      "--worktree=path:/path/to/nowhere",
      "--surface=terminal",
    ]);

    recordEnvelope("agent-launch-unknown-worktree", answer);
    expect(answer.envelope.error?.code).toBe("selector_not_found");
  });

  it("reports an unknown repo differently with and without an agent", async () => {
    const plain = await onHarness(worktreeCreateArgs(UNKNOWN_REPO_ID, uniqueName("unknown")));
    const withAgent = await onHarness(
      worktreeCreateArgs(UNKNOWN_REPO_ID, uniqueName("unknown"), { surface: "terminal" }),
    );

    recordEnvelope("worktree-create-unknown-repo", plain);
    recordEnvelope("worktree-create-agent-unknown-repo", withAgent);
    expect(plain.envelope.error?.code).toBe("repo_not_found");
    // Orca's launch path cannot tell a refused create from a lost reply here, so it reports an
    // unknown outcome and says a retry with the same operation id is safe.
    expect(withAgent.envelope.error?.code).toBe("agent_session_operation_unknown");
  });
});
