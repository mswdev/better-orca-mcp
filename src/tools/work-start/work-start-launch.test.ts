import { describe, expect, it } from "vitest";
import { WORKTREE_PS_READ_LIMIT } from "../../policy/access/operations/worktree-ps.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import { FakeTime, TERMINAL_REFERENCE } from "../../test-support/gate/agent-fakes.js";
import {
  denied,
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  createAnswer,
  LaunchWorld,
  REPO_NAME,
  terminalAgentIn,
  terminalLaunch,
  worktreeIdOf,
  worktreeRow,
} from "../../test-support/gate/launch-world.js";
import { callToolOnce, errorOf } from "../../test-support/gate/tool-client.js";
import { createWorkStartTool, ORCA_WORK_START_TOOL_NAME } from "./orca-work-start.js";

const TARGETS = new FakeTargetRegistry([pairedTarget("alpha")]);
const NEW_NAME = "fix-login";
const EXISTING_NAME = "existing";
const EXISTING_ID = worktreeIdOf(EXISTING_NAME);

/** Starts work through the tool, on a fake clock. */
function start(world: LaunchWorld, args: Record<string, unknown>) {
  return callToolOnce(
    { tools: [createWorkStartTool(new FakeTime().timing)], gate: world.gate, targets: TARGETS },
    ORCA_WORK_START_TOOL_NAME,
    { target: "alpha", repository: REPO_NAME, agent: "claude", surface: "terminal", ...args },
  );
}

/** What a failed `worktree create` left behind. */
type Leftover = "nothing" | "worktree" | "worktree and agent";

/** A world whose `worktree create` fails with the code, leaving what is given. */
function worldWhereCreateFails(
  failure: ReturnType<typeof failed>,
  leftover: Leftover,
): LaunchWorld {
  const world = new LaunchWorld();
  world.handlers.set("worktree create", (_call, current) => {
    if (leftover !== "nothing") {
      const worktreeId = current.addWorktree(NEW_NAME);
      if (leftover === "worktree and agent") {
        current.agents.push(terminalAgentIn(worktreeId));
      }
    }
    return failure;
  });
  return world;
}

/** A world with an existing worktree whose `agent launch` fails, maybe starting an agent. */
function worldWhereLaunchFails(
  failure: ReturnType<typeof failed>,
  startsAgent: boolean,
): LaunchWorld {
  const world = new LaunchWorld();
  world.addWorktree(EXISTING_NAME);
  world.handlers.set("agent launch", (_call, current) => {
    if (startsAgent) {
      current.agents.push(terminalAgentIn(EXISTING_ID));
    }
    return failure;
  });
  return world;
}

describe("orca_work_start after a failed launch in a new worktree", () => {
  it("reports a created worktree with the launch's error, deleting nothing", async () => {
    const world = worldWhereCreateFails(
      failed("orca_error", { orcaCode: "agent_launch_failed", orcaMessage: "Launch failed." }),
      "worktree",
    );

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      worktree: { created: true, untrusted: { worktreeId: worktreeIdOf(NEW_NAME) } },
      launch: {
        status: "failed",
        error: {
          code: "orca_error",
          orcaCode: "agent_launch_failed",
          message: expect.not.stringContaining("Launch failed."),
          untrusted: { message: "Launch failed." },
        },
      },
      check: { worktree: "found", agents: [], agentsDetermined: true },
    });
    expect(result.structuredContent?.agent).toBeUndefined();
    expect(
      world
        .commands()
        .filter((command) => command.includes("remove") || command.includes("delete")),
    ).toEqual([]);
  });

  it("reports a launch whose answer was lost as unconfirmed, with what the look found", async () => {
    const world = worldWhereCreateFails(failed("timeout"), "worktree and agent");

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent).toMatchObject({
      launch: { status: "unconfirmed", error: { code: "timeout" } },
      check: { worktree: "found", agents: [TERMINAL_REFERENCE], agentsDetermined: true },
    });
  });

  it.each([
    ["agent_session_operation_unknown", { orcaCode: "agent_session_operation_unknown" }],
    ["runtime_timeout", { orcaCode: "runtime_timeout" }],
  ])("never reports Orca's %s as started", async (_name, details) => {
    const world = worldWhereCreateFails(failed("orca_error", details), "worktree");

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.launch).toMatchObject({ status: "unconfirmed" });
  });

  it("says Orca's refusal created nothing when the look finds nothing", async () => {
    const world = worldWhereCreateFails(
      failed("orca_error", { orcaCode: "repo_not_found" }),
      "nothing",
    );

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(errorOf(result)).toMatchObject({
      code: "orca_error",
      orcaCode: "repo_not_found",
      effect: "none",
    });
    expect(String(errorOf(result).message)).toContain(
      "found no worktree or agent from this launch",
    );
  });

  it("says an unconfirmed launch may have happened when the look finds nothing", async () => {
    const world = worldWhereCreateFails(failed("timeout"), "nothing");

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(errorOf(result)).toMatchObject({ code: "timeout", effect: "unknown", retryable: false });
  });

  it.each([
    ["fails", (world: LaunchWorld) => world.failing.set("worktree ps", 1)],
    [
      "is cut short",
      (world: LaunchWorld) =>
        world.handlers.set("worktree create", (_call, current) => {
          current.truncated = true;
          return failed("timeout");
        }),
    ],
    [
      "holds more rows than it asked for",
      (world: LaunchWorld) =>
        world.handlers.set("worktree create", (_call, current) => {
          for (let index = 0; index <= WORKTREE_PS_READ_LIMIT; index += 1) {
            current.addWorktree(`other-${index}`);
          }
          return failed("timeout");
        }),
    ],
  ])("says it could not tell when the worktree listing %s", async (_name, change) => {
    const world = worldWhereCreateFails(failed("timeout"), "nothing");
    change(world);

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(errorOf(result)).toMatchObject({ code: "timeout", effect: "unknown" });
    expect(String(errorOf(result).message)).toContain("could not tell");
  });

  it("reports a found worktree whose agents could not be read", async () => {
    const world = worldWhereCreateFails(failed("timeout"), "worktree");
    world.failing.set("agent list", 0);

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.check).toEqual({
      worktree: "found",
      agents: [],
      agentsDetermined: false,
    });
  });

  it.each([
    ["a policy denial", denied("denied_by_pattern")],
    ["arguments Orca's CLI was never given", failed("invalid_arguments")],
  ])("passes on %s without looking", async (_name, refusal) => {
    const world = worldWhereCreateFails(failed("internal"), "nothing");
    world.handlers.set("worktree create", () => refusal);

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(errorOf(result).effect).toBe("none");
    expect(world.commands().filter((command) => command === "worktree ps")).toHaveLength(1);
  });
});

describe("orca_work_start after a failed launch in an existing worktree", () => {
  it("reports an agent that was not there before as unconfirmed", async () => {
    const world = worldWhereLaunchFails(failed("timeout"), true);

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(result.structuredContent).toMatchObject({
      worktree: { created: false, untrusted: { worktreeId: EXISTING_ID } },
      launch: { status: "unconfirmed" },
      check: { worktree: "found", agents: [TERMINAL_REFERENCE], agentsDetermined: true },
    });
  });

  it("does not count an agent that was there before", async () => {
    const world = worldWhereLaunchFails(failed("timeout"), false);
    world.agents.push(terminalAgentIn(EXISTING_ID));

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(errorOf(result)).toMatchObject({ code: "timeout", effect: "unknown" });
    expect(String(errorOf(result).message)).toContain(
      "found no worktree or agent from this launch",
    );
  });

  it("says it could not tell when the agents before the launch could not be read", async () => {
    const world = worldWhereLaunchFails(failed("timeout"), true);
    world.failing.set("agent list", 0);

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(String(errorOf(result).message)).toContain("could not tell");
  });

  it("finds the existing worktree by id even after it is renamed", async () => {
    const world = worldWhereLaunchFails(failed("timeout"), true);
    world.handlers.set("agent launch", (_call, current) => {
      current.worktrees = current.worktrees.map((row) => ({ ...row, displayName: "renamed" }));
      current.agents.push(terminalAgentIn(EXISTING_ID));
      return failed("timeout");
    });

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(result.structuredContent?.check).toMatchObject({ worktree: "found" });
  });
});

describe("orca_work_start with identifiers it does not pass on", () => {
  it("leaves out ids that would have to be changed to be shown", async () => {
    const odd = "id-with-bell\u0007";
    const world = new LaunchWorld();
    world.repos = [{ ...world.repos[0], id: `repo-${odd}` }];
    world.worktrees = [{ ...worktreeRow(EXISTING_NAME), repoId: `repo-${odd}` }];
    world.handlers.set("agent launch", (call) =>
      succeeded(call, { ...terminalLaunch(`wt-${odd}`), outcome: { kind: "browser" } }),
    );

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(result.structuredContent?.repository).toEqual({ untrusted: { name: REPO_NAME } });
    expect(result.structuredContent?.worktree).toMatchObject({
      created: false,
      untrusted: { title: EXISTING_NAME },
    });
    expect(JSON.stringify(result.structuredContent)).not.toContain("\\u0007");
  });

  it("leaves out a created worktree's id that would have to be changed", async () => {
    const world = new LaunchWorld();
    world.handlers.set("worktree create", (call) => {
      const answer = createAnswer(NEW_NAME, {
        ...terminalLaunch(worktreeIdOf(NEW_NAME)),
        outcome: { kind: "browser" },
      });
      return succeeded(call, {
        ...answer,
        worktree: { ...(answer.worktree as object), id: "wt\u001b[2J" },
      });
    });

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.worktree).toEqual({
      created: true,
      untrusted: { branch: `refs/heads/${NEW_NAME}`, title: NEW_NAME },
    });
  });

  it("does not count an agent in the new worktree that has no reference", async () => {
    const world = worldWhereCreateFails(failed("timeout"), "nothing");
    world.handlers.set("worktree create", (_call, current) => {
      const worktreeId = current.addWorktree(NEW_NAME);
      const agent = terminalAgentIn(worktreeId, false);
      current.agents.push({
        ...agent,
        ...(agent.ps === undefined ? {} : { ps: { ...agent.ps, hasLivePty: false } }),
      });
      return failed("timeout");
    });

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.check).toEqual({
      worktree: "found",
      agents: [],
      agentsDetermined: true,
    });
  });
});

describe("orca_work_start with a launch answer it does not expect", () => {
  it("reports a surface word it does not know, and no reference", async () => {
    const world = new LaunchWorld();
    world.addWorktree(EXISTING_NAME);
    world.handlers.set("agent launch", (call) => {
      const launch = terminalLaunch(EXISTING_ID);
      return succeeded(call, {
        ...launch,
        outcome: { kind: "browser" },
        receipt: undefined,
        prompt: undefined,
      });
    });

    const result = await start(world, { existingWorktree: EXISTING_ID });

    expect(result.structuredContent).toMatchObject({
      surface: "browser",
      launch: { status: "launched" },
    });
    expect(result.structuredContent?.agent).toBeUndefined();
    expect(result.structuredContent?.agentNote).toEqual(expect.any(String));
  });

  it.each(ONE_LINE_BREAKS)(
    "keeps the created worktree's names and the receipt's sentence on one line: %s is U+FFFD",
    async (_name, lineBreak) => {
      const world = new LaunchWorld();
      world.handlers.set("worktree create", (call) => {
        const launch = terminalLaunch(worktreeIdOf(NEW_NAME));
        const receipt = {
          ...(launch.receipt as object),
          detail: `Started in a terminal.${lineBreak}As asked.`,
        };
        const answer = createAnswer(NEW_NAME, { ...launch, receipt });
        const worktree = {
          id: worktreeIdOf(NEW_NAME),
          branch: `fix${lineBreak}login`,
          displayName: `Fix${lineBreak}login`,
        };
        return succeeded(call, { ...answer, worktree });
      });

      const result = await start(world, { newWorktreeName: NEW_NAME });

      expect(result.structuredContent?.worktree).toMatchObject({
        untrusted: { branch: "fix\uFFFDlogin", title: "Fix\uFFFDlogin" },
      });
      expect(result.structuredContent?.launch).toMatchObject({
        receipt: { untrusted: { detail: "Started in a terminal.\uFFFDAs asked." } },
      });
    },
  );

  it("reports the created worktree from Orca's answer when it reports none of its own", async () => {
    const world = new LaunchWorld();
    world.handlers.set("worktree create", (call) =>
      succeeded(call, { launch: terminalLaunch(worktreeIdOf(NEW_NAME)) }),
    );

    const result = await start(world, { newWorktreeName: NEW_NAME });

    expect(result.structuredContent?.worktree).toEqual({
      created: true,
      untrusted: { worktreeId: worktreeIdOf(NEW_NAME) },
    });
  });
});
