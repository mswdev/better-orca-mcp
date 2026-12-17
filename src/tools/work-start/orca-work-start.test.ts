import { describe, expect, it } from "vitest";
import { GATED_FAILURE_WORDS } from "../../policy/access/gated-call.js";
import { WORKTREE_PS_READ_LIMIT } from "../../policy/access/operations/worktree-ps.js";
import { UNTRUSTED_EXPLANATION_SENTENCE } from "../../policy/access/untrusted-text.js";
import { TIERS, TRANSPORT_MODES } from "../../policy/tier.js";
import { recordedUuid } from "../../test-support/agents/recorded-answers.js";
import {
  backendByOperation,
  FakeTime,
  inventoryData,
  realGateAt,
  TERMINAL_REFERENCE,
} from "../../test-support/gate/agent-fakes.js";
import {
  denied,
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  chatLaunch,
  createAnswer,
  LaunchWorld,
  REPO_ID,
  REPO_NAME,
  repoRow,
  terminalAgentIn,
  terminalLaunch,
  worktreeIdOf,
  worktreeRow,
} from "../../test-support/gate/launch-world.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import {
  createWorkStartTool,
  MAX_PROMPT_BYTES,
  ORCA_WORK_START_TOOL,
  ORCA_WORK_START_TOOL_NAME,
} from "./orca-work-start.js";

const TARGETS = new FakeTargetRegistry([pairedTarget("alpha")]);
/** What a refusal after the model check reached the target says it may have done. */
const MODEL_CHECK_RAN =
  "The model check may have started the agent's CLI on the target to list its models, and Orca may have saved that list.";
/** What every refusal at or after the model check says was not done. */
const NOT_LAUNCHED = "No worktree was created and no agent was launched.";
const CHAT_SESSION = recordedUuid(70);
const NEW_NAME = "fix-login";
const EXISTING_NAME = "existing";

/** Starts work through the tool, on a fake clock. */
function start(world: LaunchWorld, args: Record<string, unknown>, time = new FakeTime()) {
  return callToolOnce(
    { tools: [createWorkStartTool(time.timing)], gate: world.gate, targets: TARGETS },
    ORCA_WORK_START_TOOL_NAME,
    { target: "alpha", repository: REPO_NAME, agent: "claude", surface: "terminal", ...args },
  );
}

/** A world where `worktree create` makes the worktree and starts a named terminal agent in it. */
function worldThatCreates(): LaunchWorld {
  const world = new LaunchWorld();
  world.handlers.set("worktree create", (call, current) => {
    const flags = call.args.kind === "cli" ? call.args.flags : {};
    const name = String(flags.name);
    const worktreeId = current.addWorktree(name);
    if (flags.surface === "chat") {
      return succeeded(call, createAnswer(name, chatLaunch(worktreeId, CHAT_SESSION)));
    }
    current.agents.push(terminalAgentIn(worktreeId));
    return succeeded(call, createAnswer(name, terminalLaunch(worktreeId)));
  });
  return world;
}

/** A world with an existing worktree where `agent launch` starts a named terminal agent. */
function worldWithExisting(): LaunchWorld {
  const world = new LaunchWorld();
  const worktreeId = world.addWorktree(EXISTING_NAME);
  world.handlers.set("agent launch", (call, current) => {
    current.agents.push(terminalAgentIn(worktreeId));
    return succeeded(call, terminalLaunch(worktreeId));
  });
  return world;
}

describe("orca_work_start in a new worktree", () => {
  it("checks, then creates the worktree with its agent, and reports what exists", async () => {
    const world = worldThatCreates();

    const result = await start(world, { newWorktreeName: NEW_NAME, prompt: "fix it\nthen test" });

    expect(result.structuredContent).toEqual({
      target: "alpha",
      repository: { untrusted: { id: REPO_ID, name: expect.stringContaining(REPO_NAME) } },
      worktree: {
        created: true,
        untrusted: {
          worktreeId: worktreeIdOf(NEW_NAME),
          branch: expect.stringContaining(`refs/heads/${NEW_NAME}`),
          title: expect.stringContaining(NEW_NAME),
        },
      },
      surface: "terminal",
      agent: { reference: TERMINAL_REFERENCE, mayChange: false },
      launch: {
        status: "launched",
        receipt: {
          mode: "terminal",
          reason: "requested",
          untrusted: { detail: expect.any(String) },
        },
        promptOutcome: "handed-to-terminal",
      },
    });
    expect(world.flagsOf("worktree create")).toEqual([
      {
        repo: `id:${REPO_ID}`,
        name: NEW_NAME,
        setup: "run",
        "no-parent": true,
        agent: "claude",
        surface: "terminal",
        prompt: "fix it\nthen test",
      },
    ]);
    expect(world.commands().slice(0, 3).sort()).toEqual([
      "agent installed",
      "repo list",
      "worktree ps",
    ]);
  });

  it("skips the setup scripts when asked, and passes the model and effort", async () => {
    const world = worldThatCreates();
    world.models = [{ id: "opus", efforts: ["low", "high"], effortsKnown: true }];

    await start(world, {
      newWorktreeName: NEW_NAME,
      runSetupScripts: false,
      model: "opus",
      effort: "high",
    });

    expect(world.flagsOf("worktree create")[0]).toMatchObject({
      setup: "skip",
      model: "opus",
      effort: "high",
    });
    expect(world.flagsOf("agent models")).toEqual([{ agent: "claude" }]);
  });

  it("starts a chat and names it at once by its session id", async () => {
    const world = worldThatCreates();

    const result = await start(world, {
      newWorktreeName: NEW_NAME,
      surface: "chat",
      prompt: "hello",
    });

    expect(result.structuredContent).toMatchObject({
      surface: "chat",
      agent: { reference: `s.${CHAT_SESSION}`, mayChange: false },
      launch: { status: "launched", promptOutcome: "journaled" },
    });
    expect(result.structuredContent?.agentNote).toBeUndefined();
    expect(world.commands()).not.toContain("agent list");
  });

  it("finds the repository by its id", async () => {
    const world = worldThatCreates();

    const result = await start(world, { repository: REPO_ID, newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
  });
});

describe("orca_work_start in an existing worktree", () => {
  it("launches with agent launch and reports the worktree as not created", async () => {
    const world = worldWithExisting();

    const result = await start(world, {
      existingWorktree: worktreeIdOf(EXISTING_NAME),
      model: "sonnet",
    });

    expect(result.structuredContent).toMatchObject({
      worktree: {
        created: false,
        untrusted: {
          worktreeId: worktreeIdOf(EXISTING_NAME),
          title: expect.stringContaining(EXISTING_NAME),
        },
      },
      agent: { reference: TERMINAL_REFERENCE },
      launch: { status: "launched" },
    });
    expect(world.flagsOf("agent launch")).toEqual([
      {
        worktree: `id:${worktreeIdOf(EXISTING_NAME)}`,
        agent: "claude",
        surface: "terminal",
        model: "sonnet",
      },
    ]);
    expect(world.flagsOf("agent models")).toEqual([
      { agent: "claude", worktree: `id:${worktreeIdOf(EXISTING_NAME)}` },
    ]);
  });
});

describe("orca_work_start reads only the worktree rows it asks for", () => {
  /** Puts `count` other worktrees before the world's own, as an over-long answer would. */
  function withRowsBefore(world: LaunchWorld, count: number): LaunchWorld {
    const others = Array.from({ length: count }, (_, index) => worktreeRow(`other-${index}`));
    world.worktrees.unshift(...others);
    return world;
  }

  it("launches in an existing worktree that is the last row it asks for", async () => {
    const world = withRowsBefore(worldWithExisting(), WORKTREE_PS_READ_LIMIT - 1);

    const result = await start(world, { existingWorktree: worktreeIdOf(EXISTING_NAME) });

    expect(result.structuredContent).toMatchObject({ launch: { status: "launched" } });
  });

  it("does not see an existing worktree past the rows it asks for", async () => {
    const world = withRowsBefore(worldWithExisting(), WORKTREE_PS_READ_LIMIT);

    const result = await start(world, { existingWorktree: worktreeIdOf(EXISTING_NAME) });

    expect(errorOf(result)).toMatchObject({ code: "worktree_not_found", effect: "none" });
    expect(world.commands()).not.toContain("agent launch");
  });

  it.each([
    { before: WORKTREE_PS_READ_LIMIT - 1, isRefused: true },
    { before: WORKTREE_PS_READ_LIMIT, isRefused: false },
  ])("checks a new name against the rows it asks for: $before before it", async (row) => {
    const world = withRowsBefore(worldThatCreates(), row.before);
    world.addWorktree(NEW_NAME);

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.isError === true && errorOf(result).code === "worktree_exists").toBe(
      row.isRefused,
    );
    expect(world.flagsOf("worktree create")).toHaveLength(row.isRefused ? 0 : 1);
  });
});

describe("orca_work_start refuses before creating or starting anything", () => {
  it.each([
    [
      "an unknown repository",
      (world: LaunchWorld) => world.repos.splice(0),
      "repository_not_found",
    ],
    [
      "a repository name two repositories have",
      (world: LaunchWorld) => world.repos.push(repoRow(recordedUuid(62), REPO_NAME)),
      "invalid_arguments",
    ],
    [
      "a worktree name in use as a title",
      (world: LaunchWorld) => world.worktrees.push(worktreeRow(NEW_NAME)),
      "worktree_exists",
    ],
    [
      "a worktree name in use as a folder",
      (world: LaunchWorld) =>
        world.worktrees.push({ ...worktreeRow("other"), path: `/path/to/data/${NEW_NAME}` }),
      "worktree_exists",
    ],
    [
      "a worktree name in use as a branch",
      (world: LaunchWorld) =>
        world.worktrees.push({
          ...worktreeRow("other"),
          path: "/path/to/data/other-folder",
          branch: `refs/heads/${NEW_NAME}`,
        }),
      "worktree_exists",
    ],
    [
      "an agent not installed",
      (world: LaunchWorld) => world.installed.splice(0),
      "agent_not_installed",
    ],
    [
      "a failed repository read",
      (world: LaunchWorld) => world.failing.set("repo list", 0),
      "target_unreachable",
    ],
  ])("%s", async (_name, change, code) => {
    const world = worldThatCreates();
    change(world);

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(errorOf(result)).toMatchObject({ code, effect: "none" });
    expect(String(errorOf(result).message)).toContain("Nothing was created or started.");
    expect(String(errorOf(result).message)).not.toMatch(/may have taken effect/i);
    expect(world.commands()).not.toContain("worktree create");
  });

  it("does not take a worktree of another repository with the same name for this one's", async () => {
    const world = worldThatCreates();
    world.worktrees.push(worktreeRow(NEW_NAME, recordedUuid(63)));

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
  });

  it.each([
    ["an unknown model", { model: "gpt-x" }, [{ id: "sonnet", effortsKnown: false }]],
    [
      "an effort the model does not offer",
      { model: "opus", effort: "max" },
      [{ id: "opus", efforts: ["low"], effortsKnown: true }],
    ],
    ["an effort of a model that lists none", { model: "opus", effort: "low" }, [{ id: "opus" }]],
  ])("%s", async (_name, args, models) => {
    const world = worldThatCreates();
    world.models = models;

    const result = await start(world, { newWorktreeName: NEW_NAME, ...args });

    expect(errorOf(result)).toMatchObject({ code: "model_not_available", effect: "partial" });
    expect(String(errorOf(result).message)).toContain(MODEL_CHECK_RAN);
    expect(String(errorOf(result).message)).toContain(NOT_LAUNCHED);
    expect(String(errorOf(result).message)).not.toContain("Nothing was created or started.");
    expect(world.commands()).not.toContain("worktree create");
  });

  it.each([
    [
      "refused by the gate",
      () => denied("denied_by_pattern", "Denied by the operator."),
      { code: "policy_denied", effect: "none" },
      "Denied by the operator.",
    ],
    [
      "refused by this server's backend",
      () => failed("invalid_arguments", { message: "Arguments may not contain NUL characters." }),
      { code: "invalid_arguments", effect: "none" },
      "Arguments may not contain NUL characters.",
    ],
    [
      "refused by Orca after it listed",
      () => failed("orca_error", { orcaCode: "model_catalog_unavailable", orcaMessage: "No." }),
      { code: "orca_error", orcaCode: "model_catalog_unavailable", effect: "partial" },
      "The target's Orca reported an error for this operation.",
    ],
    [
      "cut off",
      () => failed("timeout"),
      { code: "timeout", effect: "partial", retryable: true },
      "A check this tool makes before it acts did not finish.",
    ],
  ])("a model check %s says what it may have done and what was not done", async (...cases) => {
    const [, answer, details, lead] = cases;
    const world = worldThatCreates();
    world.handlers.set("agent models", answer);

    const result = await start(world, { newWorktreeName: NEW_NAME, model: "sonnet" });

    const error = errorOf(result);
    const message = String(error.message);
    expect(error).toMatchObject(details);
    expect(message.startsWith(lead)).toBe(true);
    expect(message).toContain(NOT_LAUNCHED);
    expect(message.includes(MODEL_CHECK_RAN)).toBe(details.effect === "partial");
    expect(message).not.toMatch(/may have taken effect|Nothing was created or started|A read/i);
    expect(world.commands()).not.toContain("worktree create");
  });

  it("ends a model check Orca refused with the pointer to Orca's own explanation", async () => {
    const world = worldThatCreates();
    world.handlers.set("agent models", () =>
      failed("orca_error", { orcaCode: "model_catalog_unavailable", orcaMessage: "No listing." }),
    );

    const result = await start(world, { newWorktreeName: NEW_NAME, model: "sonnet" });

    expect(errorOf(result)).toMatchObject({
      message: [
        GATED_FAILURE_WORDS.orca_error,
        MODEL_CHECK_RAN,
        NOT_LAUNCHED,
        UNTRUSTED_EXPLANATION_SENTENCE,
      ].join(" "),
      untrusted: { message: "No listing." },
    });
  });

  it("lets Orca judge the effort when it could not learn the model's efforts", async () => {
    const world = worldThatCreates();

    const result = await start(world, {
      newWorktreeName: NEW_NAME,
      model: "sonnet",
      effort: "xhigh",
    });

    expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
  });

  it.each([
    ["an unknown worktree", worktreeIdOf("missing"), "worktree_not_found"],
    [
      "a worktree of another repository",
      worktreeIdOf(EXISTING_NAME, recordedUuid(63)),
      "invalid_arguments",
    ],
  ])("%s", async (_name, existingWorktree, code) => {
    const world = worldWithExisting();
    world.worktrees.push(worktreeRow(EXISTING_NAME, recordedUuid(63)));

    const result = await start(world, { existingWorktree });

    expect(errorOf(result)).toMatchObject({ code, effect: "none" });
    expect(world.commands()).not.toContain("agent launch");
  });

  it.each([
    ["no worktree", {}],
    [
      "both worktrees",
      { newWorktreeName: NEW_NAME, existingWorktree: worktreeIdOf(EXISTING_NAME) },
    ],
    ["an effort without a model", { newWorktreeName: NEW_NAME, effort: "high" }],
    [
      "setup scripts for an existing worktree",
      { existingWorktree: worktreeIdOf(EXISTING_NAME), runSetupScripts: true },
    ],
    ["a worktree name that is a path", { newWorktreeName: "../escape" }],
    ["a worktree name that is a flag", { newWorktreeName: "--force" }],
    ["a worktree id with a control character", { existingWorktree: `${REPO_ID}::/path/\u001b` }],
    ["an agent id that is a flag", { newWorktreeName: NEW_NAME, agent: "--yolo" }],
    ["another surface", { newWorktreeName: NEW_NAME, surface: "browser" }],
    [
      "a prompt with an escape sequence",
      { newWorktreeName: NEW_NAME, prompt: "go\u001b]0;x\u0007" },
    ],
    [
      "a prompt longer than the bound",
      { newWorktreeName: NEW_NAME, prompt: "x".repeat(MAX_PROMPT_BYTES + 1) },
    ],
    ["an unknown argument", { newWorktreeName: NEW_NAME, host: "ssh:one" }],
  ])("%s, with no call at all", async (_name, args) => {
    const world = worldThatCreates();

    const result = await start(world, args);

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
    expect([world.gate.calls, world.gate.authorizations]).toEqual([[], []]);
  });
});

describe("orca_work_start through the real policy gate", () => {
  const cases = TIERS.flatMap((tier) => TRANSPORT_MODES.map((mode) => [tier, mode] as const));

  it.each(cases)(
    "at %s over %s launches in an existing worktree, with a model, only when the tier allows exec",
    async (tier, mode) => {
      const existingId = worktreeIdOf(EXISTING_NAME);
      const backend = backendByOperation({
        "repo list": { repos: [repoRow(REPO_ID, REPO_NAME)] },
        "agent installed": { agents: [{ id: "claude" }] },
        "agent models": { models: [{ id: "sonnet", effortsKnown: false }] },
        "agent list": { agents: [], truncated: false },
        "worktree ps": {
          worktrees: [worktreeRow(EXISTING_NAME)],
          totalCount: 1,
          truncated: false,
          hostScope: { hostIds: ["local"], omittedHostIds: [] },
        },
        "agent launch": chatLaunch(existingId, CHAT_SESSION),
      });

      const result = await callToolOnce(
        {
          tools: [ORCA_WORK_START_TOOL],
          gate: realGateAt(tier, backend),
          targets: TARGETS,
          tier,
          mode,
        },
        ORCA_WORK_START_TOOL_NAME,
        {
          target: "alpha",
          repository: REPO_NAME,
          existingWorktree: existingId,
          agent: "claude",
          surface: "chat",
          model: "sonnet",
        },
      );

      const commands = backend.requests.map((request) => request.operation.name);
      if (tier === "observe" || tier === "message") {
        expect(errorOf(result)).toMatchObject({
          code: "policy_denied",
          reason: "tier",
          effect: "none",
        });
        expect(commands).toEqual([]);
      } else {
        expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
        expect(commands).toContain("agent models");
        expect(commands.at(-1)).toBe("agent launch");
      }
    },
  );

  it.each(cases)("at %s over %s starts work only when the tier allows exec", async (tier, mode) => {
    const worktreeId = worktreeIdOf(NEW_NAME);
    const backend = backendByOperation({
      "repo list": { repos: [repoRow(REPO_ID, REPO_NAME)] },
      "agent installed": { agents: [{ id: "claude" }] },
      ...inventoryData([]),
      "worktree create": createAnswer(NEW_NAME, chatLaunch(worktreeId, CHAT_SESSION)),
    });

    const result = await callToolOnce(
      {
        tools: [ORCA_WORK_START_TOOL],
        gate: realGateAt(tier, backend),
        targets: TARGETS,
        tier,
        mode,
      },
      ORCA_WORK_START_TOOL_NAME,
      {
        target: "alpha",
        repository: REPO_NAME,
        newWorktreeName: NEW_NAME,
        agent: "claude",
        surface: "chat",
      },
    );

    const commands = backend.requests.map((request) => request.operation.name);
    if (tier === "observe" || tier === "message") {
      expect(errorOf(result)).toMatchObject({
        code: "policy_denied",
        reason: "tier",
        effect: "none",
      });
      expect(commands).toEqual([]);
    } else {
      expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
      expect(commands).toContain("worktree create");
    }
  });
});
