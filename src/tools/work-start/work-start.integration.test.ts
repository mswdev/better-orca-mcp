/**
 * Container integration tests for orca_work_start, through the built entry point and a real MCP
 * client, over stdio and over HTTP. The harness server's `claude` is the stub agent. Every
 * worktree this file creates carries its name prefix and is removed after the file, found by
 * that prefix so a failed assertion cannot leave one behind.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resultOf } from "../../test-support/agents/harness-client.js";
import {
  harnessRepoId,
  STUB_AGENT,
  worktreeCreateArgs,
} from "../../test-support/agents/stub-agents.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  actedOperations,
  callTool,
  refusedOperations,
  startToolServer,
  type ToolServer,
  TRANSPORTS,
} from "../../test-support/server/tool-server.js";

/** The prefix of every worktree this file creates; unique to one run of the file. */
const NAME_PREFIX = `ws${randomUUID().slice(0, 6)}`;
/** The harness project's name, as `repo list` gives it. */
const PROJECT_NAME = "project";
/** The operations that create or start something, which a refused call must never reach. */
const ACTION_OPERATIONS = ["cli:worktree create", "cli:agent launch"];

/** What orca_work_start returns. */
interface WorkStartOutput {
  worktree: { created: boolean; untrusted: { worktreeId?: string; title?: string } };
  surface: string;
  agent?: { reference: string; mayChange: boolean };
  agentNote?: string;
  launch: { status: string; receipt?: { mode: string; reason: string } };
}

/** One `worktree ps` row, as the tests read it. */
interface WorktreeRow {
  worktreeId: string;
  displayName: string;
  agents: Array<{ agentType: string; orcaSessionId?: string | null; address?: string }>;
}

let nameCount = 0;

/** A worktree name with this file's prefix. */
function newName(): string {
  nameCount += 1;
  return `${NAME_PREFIX}-${nameCount}`;
}

/** Every worktree on the harness. */
async function harnessWorktrees(): Promise<WorktreeRow[]> {
  const ps = await resultOf<{ worktrees: WorktreeRow[] }>(["worktree", "ps", "--limit=1000"]);
  return ps.worktrees;
}

/** Removes every worktree whose name has this file's prefix. */
async function removePrefixedWorktrees(): Promise<void> {
  for (const row of await harnessWorktrees()) {
    if (row.displayName.startsWith(NAME_PREFIX)) {
      rememberWorktree(row.worktreeId);
    }
  }
  await removeCreatedWorktrees();
}

/** Whether a worktree with that name exists on the harness. */
async function worktreeNamed(name: string): Promise<WorktreeRow | undefined> {
  return (await harnessWorktrees()).find((row) => row.displayName === name);
}

/** The audit records of calls allowed to create or start something, or that did. */
function actionsAudited(server: ToolServer): string[] {
  return actedOperations(server.dataPath).filter((operation) =>
    ACTION_OPERATIONS.includes(operation),
  );
}

afterAll(async () => {
  await removePrefixedWorktrees();
});

describe.each(TRANSPORTS)("orca_work_start over %s at the full tier", (transport) => {
  let server: ToolServer;

  /** Starts work through the tool. */
  function start(args: Record<string, unknown>) {
    return callTool<WorkStartOutput>(server.client, "orca_work_start", {
      target: HARNESS_ENVIRONMENT_NAME,
      repository: PROJECT_NAME,
      agent: STUB_AGENT,
      runSetupScripts: false,
      ...args,
    });
  }

  beforeAll(async () => {
    assertInsideRunner();
    server = await startToolServer(transport, "full");
  });

  afterAll(async () => {
    await server.close();
  });

  it("creates a worktree with a terminal agent and names the agent", async () => {
    const name = newName();

    const started = await start({ newWorktreeName: name, surface: "terminal", prompt: "hello" });

    expect(started.output).toMatchObject({
      worktree: { created: true, untrusted: { title: name } },
      surface: "terminal",
      launch: { status: "launched", receipt: { mode: "terminal", reason: "requested" } },
    });
    expect(started.output.agent?.reference).toMatch(/^[st]\./);
    const row = await worktreeNamed(name);
    expect(row?.worktreeId).toBe(started.output.worktree.untrusted.worktreeId);
    expect(row?.agents.some((agent) => agent.agentType === STUB_AGENT)).toBe(true);
  });

  it("creates a worktree with a chat, by the repository's id, and names the chat at once", async () => {
    const name = newName();

    const started = await start({
      repository: await harnessRepoId(),
      newWorktreeName: name,
      surface: "chat",
      prompt: "hello",
    });

    expect(started.output).toMatchObject({
      worktree: { created: true },
      surface: "chat",
      agent: { reference: expect.stringMatching(/^s\./), mayChange: false },
      launch: { status: "launched" },
    });
    expect(started.output.agentNote).toBeUndefined();
  });

  it.each(["terminal", "chat"] as const)(
    "starts a %s agent in an existing worktree",
    async (surface) => {
      const name = newName();
      const created = await resultOf<{ worktree: { id: string } }>(
        worktreeCreateArgs(await harnessRepoId(), name),
      );

      const started = await start({
        existingWorktree: created.worktree.id,
        surface,
        prompt: "hello",
        runSetupScripts: undefined,
      });

      expect(started.output).toMatchObject({
        worktree: { created: false, untrusted: { worktreeId: created.worktree.id } },
        surface,
        launch: { status: "launched" },
      });
    },
  );

  it("refuses an unknown repository at the check, creating nothing", async () => {
    const name = newName();
    const before = actionsAudited(server);

    const started = await start({
      repository: "no-such-repository",
      newWorktreeName: name,
      surface: "terminal",
    });

    expect(started.error).toMatchObject({ code: "repository_not_found", effect: "none" });
    expect(actionsAudited(server)).toEqual(before);
    expect(await worktreeNamed(name)).toBeUndefined();
  });

  it("refuses an unknown model at the check, creating no worktree", async () => {
    const name = newName();
    const before = actionsAudited(server);

    const started = await start({
      newWorktreeName: name,
      surface: "chat",
      model: "no-such-model",
    });

    // The model check may have started the agent's CLI to list its models, so not `none`.
    expect(started.error).toMatchObject({ code: "model_not_available", effect: "partial" });
    expect(String(started.error?.message)).toContain(
      "No worktree was created and no agent was launched.",
    );
    expect(actionsAudited(server)).toEqual(before);
    expect(await worktreeNamed(name)).toBeUndefined();
  });
});

describe.each([
  ["stdio", "observe"],
  ["http", "message"],
] as const)("orca_work_start over %s at the %s tier", (transport, tier) => {
  let server: ToolServer;

  beforeAll(async () => {
    assertInsideRunner();
    server = await startToolServer(transport, tier);
  });

  afterAll(async () => {
    await server.close();
  });

  it("refuses before any call, creating and starting nothing", async () => {
    const name = newName();

    const started = await callTool(server.client, "orca_work_start", {
      target: HARNESS_ENVIRONMENT_NAME,
      repository: PROJECT_NAME,
      newWorktreeName: name,
      agent: STUB_AGENT,
      surface: "terminal",
    });

    expect(started.error).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
    expect(actionsAudited(server)).toEqual([]);
    expect(refusedOperations(server.dataPath)).toContain("cli:worktree create");
    expect(await worktreeNamed(name)).toBeUndefined();
  });
});
