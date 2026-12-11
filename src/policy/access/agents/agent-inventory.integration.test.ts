/**
 * Container integration tests for the agent inventory and agent resolution, through the real
 * policy gate and CLI backend, against the harness server's stub agents. They run only inside the
 * harness runner container.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../../../test-support/_shared/wait-for.js";
import { onHarness, requireResult } from "../../../test-support/agents/harness-client.js";
import {
  closeTerminal,
  launchChatStub,
  launchTerminalStub,
  STUB_DIRECTIVES,
  type TerminalStub,
  waitForAgentRow,
  waitForProgramStatus,
} from "../../../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../../test-support/agents/workspace-cleanup.js";
import { HARNESS_TARGET, harnessCaller } from "../../../test-support/gate/harness-gate.js";
import { type AgentInventory, readAgentInventory } from "./agent-inventory.js";
import type { AgentRecord } from "./agent-record.js";
import {
  AgentNotFoundError,
  InvalidAgentReferenceError,
  resolveAgent,
} from "./agent-resolution.js";

const CALLER = harnessCaller("integration_test");

/** The agents this file starts. */
interface Stubs {
  terminal: TerminalStub;
  terminalAtPermission: TerminalStub;
  terminalAtQuestion: TerminalStub;
  chat: string;
  chatAtQuestion: string;
  chatAtPermission: string;
  chatWithoutTurn: string;
}

/** Reads the harness's inventory, which must succeed. */
async function inventory(): Promise<AgentInventory> {
  const outcome = await readAgentInventory(CALLER, { target: HARNESS_TARGET });
  if (outcome.status !== "succeeded") {
    throw new Error(`the inventory was ${outcome.status}`);
  }
  return outcome.answer;
}

/** The inventory row for a session, once it is in a state. */
function rowOf(orcaSessionId: string, state?: string): Promise<AgentRecord> {
  return waitFor(
    async () => {
      const { agents } = await inventory();
      const row = agents.find((agent) => agent.reference === `s.${orcaSessionId}`);
      return row !== undefined && (state === undefined || row.state === state) ? row : undefined;
    },
    { waitingFor: `the inventory to show s.${orcaSessionId} in state ${state ?? "any"}` },
  );
}

/** Whether the terminal is still connected, as `terminal show` reports it. */
async function isTerminalConnected(handle: string): Promise<boolean> {
  const shown = requireResult(
    await onHarness<{ terminal: { connected?: boolean } }>([
      "terminal",
      "show",
      `--terminal=${handle}`,
    ]),
  );
  return shown.terminal.connected === true;
}

/** Starts a chat with no turn, then sends it a prompt and waits for the state it leads to. */
async function chatAt(name: string, directive: string, orcaState: string): Promise<string> {
  const chat = await launchChatStub({ name });
  requireResult(await onHarness(["agent", "send", chat.sessionId, `please ${directive}`]));
  await waitForAgentRow(chat.sessionId, orcaState);
  return chat.sessionId;
}

/** Starts a terminal stub at a prompt and waits until its terminal status is blocked. */
async function terminalAt(name: string, directive: string): Promise<TerminalStub> {
  const stub = await launchTerminalStub({ name, prompt: `please ${directive}` });
  await waitForProgramStatus(stub.handle, "blocked");
  return stub;
}

/** Starts every agent the tests read, one at a time: they share one Orca server. */
async function startStubs(): Promise<Stubs> {
  const terminal = await launchTerminalStub({ name: "inventory-terminal" });
  await waitForProgramStatus(terminal.handle, "idle");
  return {
    terminal,
    terminalAtPermission: await terminalAt("inventory-t-perm", STUB_DIRECTIVES.permission),
    terminalAtQuestion: await terminalAt("inventory-t-question", STUB_DIRECTIVES.question),
    chat: (await launchChatStub({ name: "inventory-chat", prompt: "hello inventory" })).sessionId,
    chatAtQuestion: await chatAt("inventory-c-question", STUB_DIRECTIVES.question, "waiting"),
    chatAtPermission: await chatAt("inventory-c-perm", STUB_DIRECTIVES.permission, "blocked"),
    chatWithoutTurn: (await launchChatStub({ name: "inventory-c-quiet" })).sessionId,
  };
}

describe("the agent inventory against the harness", () => {
  let stubs: Stubs;
  /** Terminals whose agent exited: the shell lives on until the terminal is closed. */
  const exitedTerminals: string[] = [];

  beforeAll(async () => {
    stubs = await startStubs();
  });

  afterAll(async () => {
    const terminals = [stubs?.terminal, stubs?.terminalAtPermission, stubs?.terminalAtQuestion];
    for (const stub of terminals) {
      if (stub !== undefined) await closeTerminal(stub.handle);
    }
    for (const handle of exitedTerminals) {
      await closeTerminal(handle);
    }
    await removeCreatedWorktrees();
  });

  it("lists a terminal agent as live, by session, with Orca's state beside its own", async () => {
    const row = await rowOf(stubs.terminal.orcaSessionId);

    expect(row).toMatchObject({
      target: "harness",
      kind: "terminal",
      agentType: "claude",
      hostsLiveAgent: true,
      hasConversation: true,
    });
    expect(["working", "done"]).toContain(row.orcaState);
  });

  it.each([
    ["terminalAtPermission", "permission"],
    ["terminalAtQuestion", "question"],
  ] as const)("reads what a terminal agent waits for (%s)", async (stub, blockedOn) => {
    const row = await rowOf(stubs[stub].orcaSessionId, "waiting_for_user");

    expect(row).toMatchObject({ kind: "terminal", blockedOn, hostsLiveAgent: true });
  });

  it("lists chats: done, waiting on a question, blocked on a permission", async () => {
    const done = await rowOf(stubs.chat, "done");
    const question = await rowOf(stubs.chatAtQuestion, "waiting_for_user");
    const permission = await rowOf(stubs.chatAtPermission, "waiting_for_user");

    expect(done).toMatchObject({ kind: "chat", hostsLiveAgent: true, orcaState: "done" });
    expect(done.lastMessage).toBe("Stub reply: hello inventory");
    expect(question).toMatchObject({ blockedOn: "question", orcaState: "waiting" });
    expect(permission).toMatchObject({ blockedOn: "permission", orcaState: "blocked" });
  });

  it("reads the whole listing, with details from worktree ps", async () => {
    const answer = await inventory();

    expect(answer).toMatchObject({
      isComplete: true,
      unreadableCount: 0,
      details: { read: true, isComplete: true },
    });
  });

  it("resolves a terminal agent to its session id and its live terminal's handle", async () => {
    const reference = `s.${stubs.terminal.orcaSessionId}`;

    const outcome = await resolveAgent(CALLER, { target: HARNESS_TARGET, reference });

    expect(outcome.status === "succeeded" && outcome.answer.selectors).toEqual({
      orcaSessionId: stubs.terminal.orcaSessionId,
      terminalHandle: stubs.terminal.handle,
    });
  });

  it("resolves a chat to its session id only", async () => {
    const outcome = await resolveAgent(CALLER, {
      target: HARNESS_TARGET,
      reference: `s.${stubs.chat}`,
    });

    expect(outcome.status === "succeeded" && outcome.answer.selectors).toEqual({
      orcaSessionId: stubs.chat,
    });
  });

  it("does not find a chat that has not had a turn: Orca lists it only after one", async () => {
    const resolving = resolveAgent(CALLER, {
      target: HARNESS_TARGET,
      reference: `s.${stubs.chatWithoutTurn}`,
    });

    await expect(resolving).rejects.toBeInstanceOf(AgentNotFoundError);
  });

  it("refuses a reference in Orca's own form, and finds no agent for an unknown one", async () => {
    const own = `orca_session_id:${stubs.chat}`;
    const unknown = "s.00000000-0000-4000-8000-000000000000";

    await expect(
      resolveAgent(CALLER, { target: HARNESS_TARGET, reference: own }),
    ).rejects.toBeInstanceOf(InvalidAgentReferenceError);
    await expect(
      resolveAgent(CALLER, { target: HARNESS_TARGET, reference: unknown }),
    ).rejects.toBeInstanceOf(AgentNotFoundError);
  });

  it("stops reporting a terminal agent as live once its terminal is closed", async () => {
    const stub = await launchTerminalStub({ name: "inventory-closed" });
    await closeTerminal(stub.handle);

    const row = await waitFor(
      async () => {
        const { agents } = await inventory();
        const found = agents.find((agent) => agent.reference === `s.${stub.orcaSessionId}`);
        return found === undefined || !found.hostsLiveAgent ? { found } : undefined;
      },
      { waitingFor: "the closed terminal's agent to stop being live" },
    );

    expect(row.found?.hostsLiveAgent ?? false).toBe(false);
  });

  it("stops reporting an agent as live once it exits, while its terminal stays connected", async () => {
    const stub = await launchTerminalStub({ name: "inventory-exited" });
    exitedTerminals.push(stub.handle);
    await waitForProgramStatus(stub.handle, "idle");
    const reference = `s.${stub.orcaSessionId}`;
    expect((await rowOf(stub.orcaSessionId)).hostsLiveAgent).toBe(true);

    requireResult(
      await onHarness([
        "terminal",
        "send",
        `--terminal=${stub.handle}`,
        `--text=please ${STUB_DIRECTIVES.exit}`,
        "--enter",
      ]),
    );
    const live = await waitFor(
      async () => {
        const { agents } = await inventory();
        const found = agents.find((agent) => agent.reference === reference);
        return found?.hostsLiveAgent === true ? undefined : { found };
      },
      { waitingFor: "the exited agent to stop being live" },
    );

    expect(live.found?.hostsLiveAgent ?? false).toBe(false);
    expect(await isTerminalConnected(stub.handle)).toBe(true);
    await expect(
      resolveAgent(CALLER, { target: HARNESS_TARGET, reference }),
    ).rejects.toBeInstanceOf(AgentNotFoundError);
  });
});
