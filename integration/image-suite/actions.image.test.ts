/**
 * The image suite's runner side for the acting tools: the product image sends to the harness's
 * stub agents, waits for their turns, answers their prompts and starts work, at the default tier;
 * and at the message tier it sends but is refused a work start and a permission answer, with
 * nothing created or typed. The host then checks that the refused operations never reached the
 * message product's audit log.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resultOf } from "../../src/test-support/agents/harness-client.js";
import { pointerLine } from "../../src/test-support/agents/mail.js";
import {
  closeTerminal,
  launchChatStub,
  launchTerminalStub,
  STUB_AGENT,
  STUB_DIRECTIVES,
  type TerminalStub,
  uniqueName,
  waitForProgramStatus,
} from "../../src/test-support/agents/stub-agents.js";
import {
  readStubRecords,
  typedText,
  waitForStubRecord,
} from "../../src/test-support/agents/stub-records.js";
import { endLaunchHold, submitPrompt } from "../../src/test-support/agents/terminal-input.js";
import {
  rememberWorktree,
  removeCreatedWorktrees,
} from "../../src/test-support/agents/workspace-cleanup.js";
import { assertInsideRunner, HARNESS_ENVIRONMENT_NAME } from "../../src/test-support/orca-cli.js";
import { FULL_PRODUCT, MESSAGE_PRODUCT, ProductSession } from "./product-client.js";

/** Text that must never reach a terminal: tests look for it in the terminal afterwards. */
const NEVER_TYPED = "NEVER-TYPED-MARKER";
/** How long a refused call is given to have typed anything before the terminal is read. */
const SETTLE_MS = 1500;
/** A wait long enough for a stub's turn. */
const TURN_WAIT_SECONDS = 20;
/** The harness project's name, as `repo list` gives it. */
const PROJECT_NAME = "project";
/** The answer typed to a stub's question. */
const ANSWER = "use the blue one";

/** A tool's outcome: its structured output, or the error it returned. */
interface Outcome {
  readonly isError: boolean;
  readonly output: Record<string, unknown>;
  readonly error: Record<string, unknown>;
}

/** Calls a tool on the harness target and keeps its output or its error. */
async function act(session: ProductSession, name: string, args: Record<string, unknown>) {
  const result = await session.callTool(name, { target: HARNESS_ENVIRONMENT_NAME, ...args });
  const [block] = (result.content ?? []) as { text?: string }[];
  const isError = result.isError === true;
  const error = isError ? (JSON.parse(block?.text ?? "{}").error ?? {}) : {};
  const output = (result.structuredContent ?? {}) as Record<string, unknown>;
  return { isError, output, error } satisfies Outcome;
}

/** A pause. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** The names of the harness's worktrees. */
async function worktreeNames(): Promise<string[]> {
  const ps = await resultOf<{ worktrees: { displayName: string }[] }>([
    "worktree",
    "ps",
    "--limit=1000",
  ]);
  return ps.worktrees.map((row) => row.displayName);
}

const handles: string[] = [];

/** Starts a terminal stub, closed after the file. */
async function startStub(name: string, prompt?: string): Promise<TerminalStub> {
  const stub = await launchTerminalStub({ name: `image-${name}`, prompt });
  handles.push(stub.handle);
  return stub;
}

beforeAll(() => assertInsideRunner());

afterAll(async () => {
  await Promise.all(handles.map((handle) => closeTerminal(handle)));
  await removeCreatedWorktrees();
});

describe("the product image acting at its default tier", () => {
  let session: ProductSession;

  beforeAll(async () => {
    session = await ProductSession.connect(FULL_PRODUCT);
  });

  afterAll(async () => {
    await session?.close();
  });

  it("sends a message to a chat and waits for that turn's outcome: done, success", async () => {
    const chat = await launchChatStub({ name: "image-act-chat", prompt: "hello" });
    const agent = `s.${chat.sessionId}`;

    const sent = await act(session, "orca_agent_send", { agent, message: "the second turn" });
    const waited = await act(session, "orca_agent_wait", {
      agent,
      requestId: sent.output.requestId,
      timeoutSeconds: TURN_WAIT_SECONDS,
    });

    expect(sent.output).toMatchObject({ kind: "chat", status: "accepted" });
    expect(waited.output).toMatchObject({
      status: "done",
      outcome: "success",
      requestId: sent.output.requestId,
    });
  });

  it("mails a terminal agent: it gets one pointer line, none of the body", async () => {
    const stub = await startStub("mail");
    await waitForProgramStatus(stub.handle, "idle");
    const before = await readStubRecords(stub.handle);

    const sent = await act(session, "orca_agent_send", {
      agent: `s.${stub.orcaSessionId}`,
      message: `${NEVER_TYPED} body`,
    });

    expect(sent.output).toMatchObject({ kind: "terminal", status: "accepted", held: false });
    const pointer = pointerLine(stub.handle);
    const records = await waitForStubRecord(
      stub.handle,
      (record) => record.label === "prompt" && record.text === pointer.trim(),
      "the stub to submit the pointer line",
    );
    expect(typedText(records.slice(before.length))).toBe(`${pointer}\r`);
    expect(typedText(records).includes(NEVER_TYPED)).toBe(false);
  });

  it("answers a permission prompt with one key and no Enter", async () => {
    const stub = await startStub("perm", `please ${STUB_DIRECTIVES.permission}`);
    await waitForProgramStatus(stub.handle, "blocked");
    const agent = `s.${stub.orcaSessionId}`;
    const blocked = await act(session, "orca_agent_wait", { agent, timeoutSeconds: 5 });
    const before = await readStubRecords(stub.handle);

    const answered = await act(session, "orca_agent_respond", { agent, choice: "1" });

    expect(blocked.output).toMatchObject({ status: "blocked", blockedOn: "permission" });
    expect(answered.output).toMatchObject({
      prompt: "permission",
      sent: { choice: "1", enter: false },
      bytesWritten: 1,
    });
    await settle();
    expect(typedText((await readStubRecords(stub.handle)).slice(before.length))).toBe("1");
  });

  it("answers a question with the text and one Enter, and the wait returns the turn's outcome", async () => {
    const stub = await startStub("question");
    await waitForProgramStatus(stub.handle, "idle");
    await endLaunchHold(stub.handle);
    await submitPrompt(stub.handle, `please ${STUB_DIRECTIVES.question}`);
    await waitForProgramStatus(stub.handle, "blocked");
    const agent = `s.${stub.orcaSessionId}`;
    const before = await readStubRecords(stub.handle);

    const answered = await act(session, "orca_agent_respond", { agent, text: ANSWER });
    const waited = await act(session, "orca_agent_wait", {
      agent,
      timeoutSeconds: TURN_WAIT_SECONDS,
    });

    expect(answered.output).toMatchObject({
      prompt: "question",
      sent: { text: ANSWER, enter: true },
      bytesWritten: ANSWER.length + 1,
    });
    expect(waited.output).toMatchObject({ status: "done" });
    expect(typedText((await readStubRecords(stub.handle)).slice(before.length))).toBe(
      `${ANSWER}\r`,
    );
  });

  it("starts work: a new worktree with a stub agent in a terminal", async () => {
    const name = uniqueName("image-work");

    const started = await act(session, "orca_work_start", {
      repository: PROJECT_NAME,
      newWorktreeName: name,
      agent: STUB_AGENT,
      surface: "terminal",
      prompt: "hello",
      runSetupScripts: false,
    });
    const worktree = started.output.worktree as { untrusted: { worktreeId?: string } } | undefined;
    if (worktree?.untrusted.worktreeId !== undefined)
      rememberWorktree(worktree.untrusted.worktreeId);

    expect(started.output).toMatchObject({
      worktree: { created: true, untrusted: { title: name } },
      surface: "terminal",
      launch: { status: "launched" },
      agent: { reference: expect.stringMatching(/^[st]\./) },
    });
    expect(await worktreeNames()).toContain(name);
  });
});

describe("the product image at the message tier", () => {
  let session: ProductSession;

  beforeAll(async () => {
    session = await ProductSession.connect(MESSAGE_PRODUCT);
  });

  afterAll(async () => {
    await session?.close();
  });

  it("sends a message to a chat: the tier allows messaging", async () => {
    const chat = await launchChatStub({ name: "image-msg-chat", prompt: "hello" });

    const sent = await act(session, "orca_agent_send", {
      agent: `s.${chat.sessionId}`,
      message: "a message from the message tier",
    });

    expect(sent.output).toMatchObject({ kind: "chat", status: "accepted" });
  });

  it("refuses a work start, creating nothing", async () => {
    const name = uniqueName("image-refused");

    const started = await act(session, "orca_work_start", {
      repository: PROJECT_NAME,
      newWorktreeName: name,
      agent: STUB_AGENT,
      surface: "terminal",
      runSetupScripts: false,
    });

    expect(started.error).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
    expect(await worktreeNames()).not.toContain(name);
  });

  it("refuses to answer a permission prompt, typing nothing", async () => {
    const stub = await startStub("msg-perm", `please ${STUB_DIRECTIVES.permission}`);
    await waitForProgramStatus(stub.handle, "blocked");
    const before = await readStubRecords(stub.handle);

    const answered = await act(session, "orca_agent_respond", {
      agent: `s.${stub.orcaSessionId}`,
      choice: "1",
    });

    expect(answered.error).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
    await settle();
    expect(await readStubRecords(stub.handle)).toEqual(before);
  });
});
