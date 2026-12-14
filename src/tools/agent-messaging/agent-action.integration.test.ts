/**
 * Container integration tests for orca_agent_send, orca_agent_wait and orca_agent_respond,
 * through the built entry point and a real MCP client, over stdio and over HTTP. The harness
 * server runs the stub agents; every terminal and worktree a test starts is closed and removed
 * after the file.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import { onHarness, requireResult, resultOf } from "../../test-support/agents/harness-client.js";
import { pointerLine } from "../../test-support/agents/mail.js";
import {
  closeTerminal,
  findPsAgentRow,
  harnessRepoId,
  launchChatStub,
  launchTerminalStub,
  STUB_DIRECTIVES,
  type TerminalStub,
  uniqueName,
  waitForAgentRow,
  waitForProgramStatus,
  worktreeCreateArgs,
} from "../../test-support/agents/stub-agents.js";
import {
  readStubRecords,
  typedText,
  waitForStubRecord,
} from "../../test-support/agents/stub-records.js";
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

/** Text that must never reach a terminal: tests look for it in the terminal afterwards. */
const NEVER_TYPED = "NEVER-TYPED-MARKER";
/** How long a refused call is given to have typed anything before the terminal is read. */
const SETTLE_MS = 1500;
/** A wait long enough for a stub's turn. */
const TURN_WAIT_SECONDS = 20;
/** A wait that ends while a turn is blocked. */
const SHORT_WAIT_SECONDS = 3;
/** The operations that act, which a refused call must never reach. */
const ACTION_OPERATIONS = ["cli:agent send", "cli:orchestration send", "cli:terminal send"];

/** What orca_agent_send returns. */
interface SendOutput {
  kind: string;
  status: string;
  requestId?: string;
  held?: boolean;
  heldReason?: string;
  warnings: string[];
  sentAt?: string;
}

/** A pause. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** The reference of a stub Orca has named. */
function referenceOf(sessionId: string): string {
  return `s.${sessionId}`;
}

/** Every line of a terminal, or `undefined` when the terminal is gone. */
async function terminalText(handle: string): Promise<string | undefined> {
  const read = await onHarness<{ terminal: { tail: string[] } }>([
    "terminal",
    "read",
    `--terminal=${handle}`,
    "--limit=2000",
  ]);
  return read.envelope.ok ? (read.envelope.result?.terminal.tail.join("\n") ?? "") : undefined;
}

/** A plain shell terminal in a new worktree, with no agent in it. */
async function startShell(): Promise<string> {
  const repoId = await harnessRepoId();
  const created = await resultOf<{ worktree: { id: string } }>(
    worktreeCreateArgs(repoId, uniqueName("act-shell")),
  );
  rememberWorktree(created.worktree.id);
  const terminal = await resultOf<{ terminal: { handle: string } }>([
    "terminal",
    "create",
    `--worktree=id:${created.worktree.id}`,
  ]);
  return terminal.terminal.handle;
}

/** Submits a prompt to a terminal stub through Orca's agent-prompt path (text and Enter together). */
async function submitPrompt(handle: string, prompt: string): Promise<void> {
  requireResult(
    await onHarness(["terminal", "send", `--terminal=${handle}`, `--text=${prompt}`, "--enter"]),
  );
}

/**
 * Waits out Orca's hold on a fresh terminal agent. Orca holds a lone Enter to a just-started
 * terminal agent until it sees the agent's input box, and refuses it if the box never appears
 * (`launchComposerAdmitsSubmit` in `src/main/runtime/terminal/input/terminal-input-dispatch.ts` at
 * the pinned commit). The stub never draws one, so one Enter to the idle stub waits the hold out;
 * whether Orca then refuses it or the stub takes it as an empty prompt does not matter.
 */
async function endLaunchHold(handle: string): Promise<void> {
  await onHarness(["terminal", "send", `--terminal=${handle}`, "--enter"], { timeoutMs: 60_000 });
}

/** Ends a terminal stub's session and waits until Orca no longer lists it. */
async function exitStub(stub: TerminalStub): Promise<void> {
  await submitPrompt(stub.handle, STUB_DIRECTIVES.exit);
  await waitFor(
    async () => ((await findPsAgentRow((row) => row.address === stub.handle)) ? undefined : true),
    { waitingFor: `Orca to drop the exited stub in ${stub.handle}` },
  );
}

describe.each(TRANSPORTS)("the agent action tools over %s at the full tier", (transport) => {
  let server: ToolServer;
  const handles: string[] = [];

  /** Starts a terminal stub, closed after the file. */
  async function startStub(name: string, prompt?: string): Promise<TerminalStub> {
    const stub = await launchTerminalStub({ name: `act-${name}`, prompt });
    handles.push(stub.handle);
    return stub;
  }

  /** Sends through the tool. */
  function send(agent: string, message: string) {
    return callTool<SendOutput>(server.client, "orca_agent_send", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent,
      message,
    });
  }

  /** Waits through the tool. */
  function wait(args: Record<string, unknown>) {
    return callTool(server.client, "orca_agent_wait", {
      target: HARNESS_ENVIRONMENT_NAME,
      ...args,
    });
  }

  /** Answers through the tool. */
  function respond(args: Record<string, unknown>) {
    return callTool(server.client, "orca_agent_respond", {
      target: HARNESS_ENVIRONMENT_NAME,
      ...args,
    });
  }

  beforeAll(async () => {
    assertInsideRunner();
    server = await startToolServer(transport, "full");
  });

  afterAll(async () => {
    await server.close();
    await Promise.all(handles.map((handle) => closeTerminal(handle)));
    await removeCreatedWorktrees();
  });

  describe("on a chat", () => {
    it("sends a message and waits for its turn to succeed", async () => {
      const chat = await launchChatStub({ name: "act-chat", prompt: "hello" });
      const agent = referenceOf(chat.sessionId);

      const sent = await send(agent, "the second turn");
      const waited = await wait({
        agent,
        requestId: sent.output.requestId,
        timeoutSeconds: TURN_WAIT_SECONDS,
      });

      expect(sent.output).toMatchObject({ kind: "chat", status: "accepted" });
      expect(sent.output.requestId).toEqual(expect.any(String));
      expect(waited.output).toMatchObject({
        status: "done",
        outcome: "success",
        requestId: sent.output.requestId,
      });
    });

    it("reports a failed turn as done with a failure", async () => {
      const chat = await launchChatStub({ name: "act-c-fail", prompt: "hello" });
      const agent = referenceOf(chat.sessionId);

      const sent = await send(agent, `please ${STUB_DIRECTIVES.fail}`);
      const waited = await wait({
        agent,
        requestId: sent.output.requestId,
        timeoutSeconds: TURN_WAIT_SECONDS,
      });

      expect(waited.output).toMatchObject({ status: "done", outcome: "failure" });
    });

    it("reports a turn blocked on a question, then a message queued behind it as timed out", async () => {
      const chat = await launchChatStub({ name: "act-c-question", prompt: "hello" });
      const agent = referenceOf(chat.sessionId);

      const asked = await send(agent, `please ${STUB_DIRECTIVES.question}`);
      const blocked = await wait({
        agent,
        requestId: asked.output.requestId,
        timeoutSeconds: SHORT_WAIT_SECONDS,
      });
      const queued = await send(agent, "a message behind the question");
      const timedOut = await wait({
        agent,
        requestId: queued.output.requestId,
        timeoutSeconds: 1,
      });

      expect(blocked.output).toMatchObject({ status: "blocked", blockedOn: "question" });
      expect(queued.output).toMatchObject({ status: "accepted" });
      expect(timedOut.output).toMatchObject({
        status: "timed_out",
        agent,
        requestId: queued.output.requestId,
      });
    });

    it("reports a turn blocked on a permission, and refuses a chat's answer in the terminal form", async () => {
      const chat = await launchChatStub({ name: "act-c-perm", prompt: "hello" });
      const agent = referenceOf(chat.sessionId);
      const asked = await send(agent, `please ${STUB_DIRECTIVES.permission}`);

      const blocked = await wait({
        agent,
        requestId: asked.output.requestId,
        timeoutSeconds: SHORT_WAIT_SECONDS,
      });
      const answered = await respond({ agent, choice: "1" });

      expect(blocked.output).toMatchObject({ status: "blocked", blockedOn: "permission" });
      expect(answered.error).toMatchObject({ code: "invalid_arguments", effect: "none" });
      expect(answered.error.message).toMatch(/`prompt` with `option` or `answers`/);
      const row = await waitForAgentRow(chat.sessionId);
      expect(row.state).toBe("blocked");
    });
  });

  describe("on a terminal agent", () => {
    it("mails the agent, which gets exactly the pointer line and none of the body", async () => {
      const stub = await startStub("mail");
      await waitForProgramStatus(stub.handle, "idle");
      const before = await readStubRecords(stub.handle);

      const sent = await send(referenceOf(stub.orcaSessionId), `${NEVER_TYPED} body`);

      expect(sent.output).toMatchObject({ kind: "terminal", status: "accepted", held: false });
      expect(sent.output.sentAt).toEqual(expect.any(String));
      const pointer = pointerLine(stub.handle);
      const records = await waitForStubRecord(
        stub.handle,
        (record) => record.label === "prompt" && record.text === pointer.trim(),
        "the stub to submit the pointer line",
      );
      expect(typedText(records.slice(before.length))).toBe(`${pointer}\r`);
      expect(typedText(records).includes(NEVER_TYPED)).toBe(false);
    });

    it("holds mail during a permission prompt, answers the prompt with one key, then delivers it", async () => {
      const stub = await startStub("perm", `please ${STUB_DIRECTIVES.permission}`);
      await waitForProgramStatus(stub.handle, "blocked");
      const agent = referenceOf(stub.orcaSessionId);
      const blocked = await wait({ agent, timeoutSeconds: TURN_WAIT_SECONDS });
      const sent = await send(agent, "held body");
      const before = await readStubRecords(stub.handle);

      const answered = await respond({ agent, choice: "1" });

      expect(blocked.output).toMatchObject({ status: "blocked", blockedOn: "permission" });
      expect(sent.output).toMatchObject({ held: true, heldReason: "recipient_delivery_held" });
      expect(answered.output).toMatchObject({
        prompt: "permission",
        sent: { choice: "1", enter: false },
        bytesWritten: 1,
      });
      const records = await waitForStubRecord(
        stub.handle,
        (record) => record.label === "prompt" && record.text === pointerLine(stub.handle).trim(),
        "the held pointer line once the prompt was answered",
      );
      expect(typedText(records.slice(before.length)).startsWith("1")).toBe(true);
    });

    it("answers a question with the text and one Enter", async () => {
      const stub = await startStub("question");
      await waitForProgramStatus(stub.handle, "idle");
      await endLaunchHold(stub.handle);
      await submitPrompt(stub.handle, `please ${STUB_DIRECTIVES.question}`);
      await waitForProgramStatus(stub.handle, "blocked");
      const agent = referenceOf(stub.orcaSessionId);
      const blocked = await wait({ agent, timeoutSeconds: TURN_WAIT_SECONDS });
      const before = await readStubRecords(stub.handle);

      const answered = await respond({ agent, text: "use the blue one" });
      const after = await wait({ agent, timeoutSeconds: TURN_WAIT_SECONDS });

      expect(blocked.output).toMatchObject({ status: "blocked", blockedOn: "question" });
      expect(answered.output).toMatchObject({
        prompt: "question",
        sent: { text: "use the blue one", enter: true },
        bytesWritten: "use the blue one".length + 1,
      });
      expect(after.output).toMatchObject({ status: "done" });
      const records = await readStubRecords(stub.handle);
      expect(typedText(records.slice(before.length))).toBe("use the blue one\r");
    });

    it("refuses to answer an idle agent, typing nothing", async () => {
      const stub = await startStub("idle");
      await waitForProgramStatus(stub.handle, "idle");
      const before = await readStubRecords(stub.handle);

      const answered = await respond({ agent: referenceOf(stub.orcaSessionId), text: NEVER_TYPED });

      expect(answered.error).toMatchObject({ code: "agent_not_waiting", effect: "none" });
      await settle();
      expect(await readStubRecords(stub.handle)).toEqual(before);
    });

    it("refuses an agent that has exited, typing nothing into its terminal", async () => {
      const stub = await startStub("exit");
      await waitForProgramStatus(stub.handle, "idle");
      const agent = referenceOf(stub.orcaSessionId);
      await exitStub(stub);

      const sent = await send(agent, `${NEVER_TYPED} after exit`);
      const answered = await respond({ agent, text: NEVER_TYPED });

      expect(sent.error.code).toBe("agent_not_found");
      expect(answered.error.code).toBe("agent_not_found");
      await settle();
      const text = await terminalText(stub.handle);
      expect(text?.includes(NEVER_TYPED) ?? false).toBe(false);
      expect(text?.includes("orchestration message") ?? false).toBe(false);
    });

    it("refuses a shell terminal with no agent, typing nothing", async () => {
      const handle = await startShell();
      handles.push(handle);
      const agent = `t.${handle}`;

      const sent = await send(agent, `${NEVER_TYPED} to a shell`);
      const answered = await respond({ agent, text: NEVER_TYPED });

      expect(sent.error.code).toBe("agent_not_found");
      expect(answered.error.code).toBe("agent_not_found");
      await settle();
      const text = await terminalText(handle);
      expect(text?.includes(NEVER_TYPED) ?? false).toBe(false);
      expect(text?.includes("orchestration message") ?? false).toBe(false);
    });
  });
});

describe.each([
  ["stdio", "observe"],
  ["http", "observe"],
  ["http", "message"],
] as const)("the agent action tools over %s at the %s tier", (transport, tier) => {
  let server: ToolServer;
  let stub: TerminalStub;

  beforeAll(async () => {
    assertInsideRunner();
    stub = await launchTerminalStub({
      name: "act-tier",
      prompt: `please ${STUB_DIRECTIVES.permission}`,
    });
    await waitForProgramStatus(stub.handle, "blocked");
    server = await startToolServer(transport, tier);
  });

  afterAll(async () => {
    await server.close();
    await closeTerminal(stub.handle);
    await removeCreatedWorktrees();
  });

  it("refuses each action the tier does not allow, with no call that acts", async () => {
    const agent = referenceOf(stub.orcaSessionId);
    const before = await readStubRecords(stub.handle);

    const answered = await callTool(server.client, "orca_agent_respond", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent,
      choice: "1",
    });
    const sent = await callTool(server.client, "orca_agent_send", {
      target: HARNESS_ENVIRONMENT_NAME,
      agent,
      message: NEVER_TYPED,
    });

    expect(answered.error).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
    if (tier === "observe") {
      expect(sent.error).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
    } else {
      expect(sent.output).toMatchObject({ held: true });
    }
    await settle();
    const acted = actedOperations(server.dataPath).filter((operation) =>
      ACTION_OPERATIONS.includes(operation),
    );
    const refused = refusedOperations(server.dataPath);
    // Each allowed call writes a decision and an outcome record; only the distinct ones matter.
    expect([...new Set(acted)]).toEqual(tier === "observe" ? [] : ["cli:orchestration send"]);
    // Each refusal is audited, at the tool's pre-check, with the arguments given.
    expect(refused).toContain("cli:terminal send");
    if (tier === "observe") {
      expect(refused).toContain("cli:orchestration send");
    }
    expect(typedText((await readStubRecords(stub.handle)).slice(before.length))).toBe("");
  });
});
