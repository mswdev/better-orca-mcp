/**
 * Container integration tests for orca_fleet_status, orca_agent_list and orca_agent_read, through
 * the real entry point and a real MCP client over stdio at the observe tier. The harness server
 * runs stub agents; the runner's own `local` target has no Orca, so it is the unreachable machine.
 * Every terminal and worktree a test starts is closed and removed after the file.
 */
import type { Client } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import { onHarness, requireResult } from "../../test-support/agents/harness-client.js";
import {
  closeTerminal,
  launchChatStub,
  launchTerminalStub,
  STUB_DIRECTIVES,
  type TerminalStub,
  waitForAgentRow,
  waitForProgramStatus,
} from "../../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  auditRecordsAfter,
  connectStdioServer,
  type DataDirectory,
  freshDataDirectory,
  type ServerConnection,
  serverVariables,
} from "../../test-support/server/server-process.js";

/** The agents this file starts. */
interface Stubs {
  terminal: TerminalStub;
  terminalAtPermission: TerminalStub;
  chat: string;
  chatAtQuestion: string;
  chatFailed: string;
  chatLines: string;
}

/** A prompt of several lines; the stub chat answers `Stub reply: ` and the prompt. */
const PROMPT_OF_LINES = "first line\nsecond line\n- a list item";

/** One agent as orca_agent_list gives it. */
interface AgentItem {
  target: string;
  agent?: string;
  kind: string;
  state: string;
  blockedOn?: string;
  hostsLiveAgent: boolean;
}

/** One machine as orca_fleet_status gives it. */
interface Machine {
  target: string;
  reachable?: boolean;
  error?: { code: string };
  agentCounts?: Record<string, number>;
}

/** One conversation entry as orca_agent_read gives it. */
interface Entry {
  kind: string;
  role?: string;
  failedTurn?: true;
  untrusted: { text?: string };
}

/** What orca_agent_read returns. */
interface ReadOutput {
  mode: string;
  modeReason: string;
  kind: string;
  conversation?: { source: string; entries: Entry[] };
  screen?: { available: boolean; untrusted: { lines: string[] } };
}

/** The structured output of a call that must succeed. */
async function call<Output>(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content).slice(0, 400)).toBeFalsy();
  return result.structuredContent as Output;
}

/** Starts a chat, sends it a prompt, and waits for the state that leads to. */
async function chatAt(name: string, prompt: string, orcaState: string): Promise<string> {
  const chat = await launchChatStub({ name });
  requireResult(await onHarness(["agent", "send", chat.sessionId, prompt]));
  await waitForAgentRow(chat.sessionId, orcaState);
  return chat.sessionId;
}

/** Starts every agent the tests read, one at a time: they share one Orca server. */
async function startStubs(): Promise<Stubs> {
  const terminal = await launchTerminalStub({ name: "tools-terminal", prompt: "hello terminal" });
  await waitForProgramStatus(terminal.handle, "idle");
  const terminalAtPermission = await launchTerminalStub({
    name: "tools-t-perm",
    prompt: `please ${STUB_DIRECTIVES.permission}`,
  });
  await waitForProgramStatus(terminalAtPermission.handle, "blocked");
  return {
    terminal,
    terminalAtPermission,
    chat: (await launchChatStub({ name: "tools-chat", prompt: "hello tools" })).sessionId,
    chatAtQuestion: await chatAt(
      "tools-c-question",
      `please ${STUB_DIRECTIVES.question}`,
      "waiting",
    ),
    chatFailed: await chatAt("tools-c-failed", `please ${STUB_DIRECTIVES.fail}`, "done"),
    chatLines: await chatAt("tools-c-lines", PROMPT_OF_LINES, "done"),
  };
}

describe("the agent read tools over stdio at the observe tier", () => {
  let stubs: Stubs;
  let data: DataDirectory;
  let server: ServerConnection;

  beforeAll(async () => {
    assertInsideRunner();
    stubs = await startStubs();
    data = freshDataDirectory();
    server = await connectStdioServer(serverVariables(data.path, { ORCA_MCP_TIER: "observe" }));
  });

  afterAll(async () => {
    await server?.close();
    data?.remove();
    for (const stub of [stubs?.terminal, stubs?.terminalAtPermission]) {
      if (stub !== undefined) await closeTerminal(stub.handle);
    }
    await removeCreatedWorktrees();
  });

  /** The harness's agents, listed with a filter. */
  async function listAgents(filters: Record<string, unknown> = {}): Promise<AgentItem[]> {
    const args = { target: HARNESS_ENVIRONMENT_NAME, limit: 100, ...filters };
    return (await call<{ agents: AgentItem[] }>(server.client, "orca_agent_list", args)).agents;
  }

  it("lists chat and terminal agents, with what each waiting one waits for", async () => {
    const agents = await waitFor(
      async () => {
        const listed = await listAgents();
        const references = new Set(listed.map((agent) => agent.agent));
        const ours = [stubs.chat, stubs.chatAtQuestion, stubs.terminal.orcaSessionId];
        return ours.every((id) => references.has(`s.${id}`)) ? listed : undefined;
      },
      { waitingFor: "orca_agent_list to list the file's agents" },
    );

    const byReference = new Map(agents.map((agent) => [agent.agent, agent]));
    expect(byReference.get(`s.${stubs.chat}`)).toMatchObject({
      kind: "chat",
      hostsLiveAgent: true,
    });
    expect(byReference.get(`s.${stubs.terminal.orcaSessionId}`)).toMatchObject({
      kind: "terminal",
      hostsLiveAgent: true,
    });
    expect(byReference.get(`s.${stubs.chatAtQuestion}`)).toMatchObject({
      kind: "chat",
      state: "waiting_for_user",
      blockedOn: "question",
    });
    expect(byReference.get(`s.${stubs.terminalAtPermission.orcaSessionId}`)).toMatchObject({
      kind: "terminal",
      state: "waiting_for_user",
      blockedOn: "permission",
    });
  });

  it("filters to the agents waiting on a person", async () => {
    const waiting = await listAgents({ waitingOnUser: true });

    expect(waiting.every((agent) => agent.state === "waiting_for_user")).toBe(true);
    expect(waiting.map((agent) => agent.agent)).toEqual(
      expect.arrayContaining([
        `s.${stubs.chatAtQuestion}`,
        `s.${stubs.terminalAtPermission.orcaSessionId}`,
      ]),
    );
  });

  it("shows every machine, the unreachable one with its error, in at most two calls a machine", async () => {
    const { machines } = await call<{ machines: Machine[] }>(
      server.client,
      "orca_fleet_status",
      {},
    );

    const harness = machines.find((machine) => machine.target === HARNESS_ENVIRONMENT_NAME);
    const local = machines.find((machine) => machine.target === "local");
    expect(harness).toMatchObject({ reachable: true });
    expect(harness?.agentCounts?.waiting_for_user).toBeGreaterThanOrEqual(2);
    expect(local).toMatchObject({ reachable: false, error: expect.any(Object) });
    // Two machines, each read with agent list and worktree ps: four outcome records in all.
    const records = await auditRecordsAfter(data.path, "orca_fleet_status", 4);
    const outcomes = records.filter(
      (record) => record.tool === "orca_fleet_status" && record.event === "outcome",
    );
    expect(outcomes.filter((record) => record.target === HARNESS_ENVIRONMENT_NAME)).toHaveLength(2);
    expect(outcomes.filter((record) => record.target === "local").length).toBeLessThanOrEqual(2);
  });

  it("reads a chat's conversation, newest last", async () => {
    const read = await call<ReadOutput>(server.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.chat}`,
    });

    expect(read).toMatchObject({ kind: "chat", mode: "conversation", modeReason: "default" });
    expect(read.conversation?.entries.at(0)).toMatchObject({
      kind: "message",
      role: "user",
      untrusted: { text: "hello tools" },
    });
    expect(read.conversation?.entries.at(-1)).toMatchObject({ kind: "message", role: "assistant" });
  });

  it("reads messages of several lines with their line feeds", async () => {
    const read = await call<ReadOutput>(server.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.chatLines}`,
    });

    const texts = read.conversation?.entries.map((entry) => entry.untrusted.text) ?? [];
    expect(texts).toContain(PROMPT_OF_LINES);
    expect(texts).toContain(`Stub reply: ${PROMPT_OF_LINES}`);
    expect(texts.join("")).not.toContain("\uFFFD");
  });

  it("reads a terminal agent's transcript", async () => {
    const read = await waitFor(
      async () => {
        const answer = await call<ReadOutput>(server.client, "orca_agent_read", {
          target: HARNESS_ENVIRONMENT_NAME,
          agent: `s.${stubs.terminal.orcaSessionId}`,
          limit: 5,
        });
        return (answer.conversation?.entries.length ?? 0) > 0 ? answer : undefined;
      },
      { waitingFor: "the terminal agent's transcript to be readable" },
    );

    expect(read).toMatchObject({ kind: "terminal", mode: "conversation" });
    expect(read.conversation?.source).toBe("transcript");
    expect(read.conversation?.entries.map((entry) => entry.untrusted.text)).toContain(
      "hello terminal",
    );
  });

  it("keeps a failed turn's error, marked", async () => {
    const read = await call<ReadOutput>(server.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.chatFailed}`,
    });

    expect(read.conversation?.entries.at(-1)).toMatchObject({ kind: "error", failedTurn: true });
  });

  it("reads a terminal agent's screen on request", async () => {
    const read = await call<ReadOutput>(server.client, "orca_agent_read", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent: `s.${stubs.terminalAtPermission.orcaSessionId}`,
      mode: "screen",
    });

    expect(read).toMatchObject({ kind: "terminal", mode: "screen", modeReason: "requested" });
    expect(read.screen?.available).toBe(true);
    expect(read.screen?.untrusted.lines.length).toBeGreaterThan(0);
  });

  it("answers agent_not_found for an agent the machine does not list", async () => {
    const result = await server.client.callTool({
      name: "orca_agent_read",
      arguments: {
        target: HARNESS_ENVIRONMENT_NAME,
        agent: "s.00000000-0000-4000-8000-000000000000",
      },
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("agent_not_found");
  });
});
