import { describe, expect, it } from "vitest";
import { recordedUuid } from "../../test-support/agents/recorded-answers.js";
import {
  FakeTime,
  TERMINAL_HANDLE,
  TERMINAL_REFERENCE,
} from "../../test-support/gate/agent-fakes.js";
import { FakeTargetRegistry, pairedTarget, succeeded } from "../../test-support/gate/gate-fakes.js";
import {
  chatLaunch,
  createAnswer,
  LaunchWorld,
  REPO_NAME,
  terminalAgentIn,
  terminalLaunch,
  worktreeIdOf,
} from "../../test-support/gate/launch-world.js";
import { callToolOnce } from "../../test-support/gate/tool-client.js";
import {
  CHAT_NOT_LISTED_NOTE,
  MAX_REFERENCE_READS,
  NO_REFERENCE_NOTE,
  REFERENCE_POLL_INTERVAL_MS,
} from "./launched-agent.js";
import { createWorkStartTool, ORCA_WORK_START_TOOL_NAME } from "./orca-work-start.js";

const TARGETS = new FakeTargetRegistry([pairedTarget("alpha")]);
const NAME = "fix-login";
const WORKTREE_ID = worktreeIdOf(NAME);

/** A world whose `worktree create` starts a terminal agent that Orca names only after so many unnamed reads. */
function worldWithTerminalAgent(namedAfterReads: number | "never" | "absent"): LaunchWorld {
  const world = new LaunchWorld();
  world.handlers.set("worktree create", (call, current) => {
    current.addWorktree(NAME);
    if (namedAfterReads !== "absent") {
      current.agents.push(terminalAgentIn(WORKTREE_ID, namedAfterReads === 0));
    }
    return succeeded(call, createAnswer(NAME, terminalLaunch(WORKTREE_ID)));
  });
  if (typeof namedAfterReads === "number") {
    let reads = 0;
    world.handlers.set("agent list", (call, current) => {
      reads += 1;
      if (reads > namedAfterReads) {
        current.agents = [terminalAgentIn(WORKTREE_ID)];
      }
      return succeeded(call, {
        agents: current.agents.map((agent) => agent.list),
        truncated: false,
      });
    });
  }
  return world;
}

/** Starts work in a new worktree on a fake clock. */
function start(world: LaunchWorld, time: FakeTime, surface = "terminal", prompt?: string) {
  return callToolOnce(
    { tools: [createWorkStartTool(time.timing)], gate: world.gate, targets: TARGETS },
    ORCA_WORK_START_TOOL_NAME,
    {
      target: "alpha",
      repository: REPO_NAME,
      newWorktreeName: NAME,
      agent: "claude",
      surface,
      ...(prompt === undefined ? {} : { prompt }),
    },
  );
}

/** How many times the inventory was read after the launch. */
function readsAfterLaunch(world: LaunchWorld): number {
  const commands = world.commands();
  return commands
    .slice(commands.indexOf("worktree create"))
    .filter((command) => command === "agent list").length;
}

describe("the reference of a new terminal agent", () => {
  it("is read once when Orca has already named the agent", async () => {
    const world = worldWithTerminalAgent(0);
    const time = new FakeTime();

    const result = await start(world, time);

    expect(result.structuredContent?.agent).toEqual({
      reference: TERMINAL_REFERENCE,
      mayChange: false,
    });
    expect([readsAfterLaunch(world), time.sleeps]).toEqual([1, []]);
  });

  it("is read at the interval until Orca names the agent", async () => {
    const world = worldWithTerminalAgent(3);
    const time = new FakeTime();

    const result = await start(world, time);

    expect(result.structuredContent?.agent).toEqual({
      reference: TERMINAL_REFERENCE,
      mayChange: false,
    });
    expect(readsAfterLaunch(world)).toBe(4);
    expect(time.sleeps).toEqual(Array(3).fill(REFERENCE_POLL_INTERVAL_MS));
  });

  it("is read a bounded number of times, then given as one that may change", async () => {
    const world = worldWithTerminalAgent("never");
    const time = new FakeTime();

    const result = await start(world, time);

    expect(result.structuredContent?.agent).toEqual({
      reference: `t.${TERMINAL_HANDLE}`,
      mayChange: true,
    });
    expect(readsAfterLaunch(world)).toBe(MAX_REFERENCE_READS);
    expect(time.sleeps).toHaveLength(MAX_REFERENCE_READS - 1);
  });

  it("stops when the reads take longer than allowed", async () => {
    const world = worldWithTerminalAgent("never");
    const time = new FakeTime();
    world.handlers.set("agent list", (call, current) => {
      time.now += 2000;
      return succeeded(call, {
        agents: current.agents.map((agent) => agent.list),
        truncated: false,
      });
    });

    await start(world, time);

    expect(readsAfterLaunch(world)).toBe(3);
  });

  it("is not given when no live agent is seen in the terminal", async () => {
    const world = worldWithTerminalAgent("absent");

    const result = await start(world, new FakeTime());

    expect(result.structuredContent?.agent).toBeUndefined();
    expect(result.structuredContent?.agentNote).toBe(NO_REFERENCE_NOTE);
    expect(result.structuredContent?.launch).toMatchObject({ status: "launched" });
  });

  it("keeps what an earlier read saw when a later read fails", async () => {
    const world = worldWithTerminalAgent("never");
    world.failing.set("agent list", 2);

    const result = await start(world, new FakeTime());

    expect(result.structuredContent?.agent).toEqual({
      reference: `t.${TERMINAL_HANDLE}`,
      mayChange: true,
    });
  });
});

describe("the reference of a new chat", () => {
  it("notes that a chat whose prompt Orca did not journal is not listed yet", async () => {
    const world = new LaunchWorld();
    world.handlers.set("worktree create", (call) => {
      const launch = { ...chatLaunch(WORKTREE_ID, recordedUuid(71)), prompt: undefined };
      return succeeded(call, createAnswer(NAME, launch));
    });

    const result = await start(world, new FakeTime(), "chat");

    expect(result.structuredContent).toMatchObject({
      agent: { reference: `s.${recordedUuid(71)}`, mayChange: false },
      agentNote: CHAT_NOT_LISTED_NOTE,
    });
  });

  it("gives no reference when Orca's session id is not one", async () => {
    const world = new LaunchWorld();
    world.handlers.set("worktree create", (call) =>
      succeeded(call, createAnswer(NAME, chatLaunch(WORKTREE_ID, "not a session id"))),
    );

    const result = await start(world, new FakeTime(), "chat", "hello");

    expect(result.structuredContent?.agent).toBeUndefined();
    expect(result.structuredContent?.agentNote).toBe(CHAT_NOT_LISTED_NOTE);
  });
});
