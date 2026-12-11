import { afterAll, describe, expect, it } from "vitest";
import { recordEnvelope } from "./envelope-recorder.js";
import { onHarness, requireResult } from "./harness-client.js";
import { pointerLine, readInbox, sendMail, waitForDelivery } from "./mail.js";
import {
  type AgentRow,
  closeTerminal,
  findPsAgentRow,
  launchTerminalStub,
  STUB_AGENT,
  STUB_DIRECTIVES,
  type TerminalStub,
  uniqueName,
  waitForProgramStatus,
} from "./stub-agents.js";
import { readStubRecords, typedText, waitForStubRecord } from "./stub-records.js";
import { removeCreatedWorktrees } from "./workspace-cleanup.js";

/** Agent states Orca reports for a live terminal agent. */
const LIVE_STATES = ["working", "done", "waiting", "blocked"];
/** Answers the stub's permission prompt; typed raw, without Enter. */
const PERMISSION_ANSWER = "1";

/** Answers the stub's permission prompt with raw input, which Orca accepts at a prompt. */
async function answerPermission(handle: string): Promise<void> {
  const answer = await onHarness([
    "terminal",
    "send",
    `--terminal=${handle}`,
    `--text=${PERMISSION_ANSWER}`,
  ]);
  recordEnvelope("terminal-send-raw-at-permission", answer);
  expect(answer.envelope.ok).toBe(true);
}

describe("terminal stub agent", () => {
  const handles: string[] = [];

  /** Starts a stub for one test and closes its terminal after the file. */
  async function startStub(name: string, prompt?: string): Promise<TerminalStub> {
    const stub = await launchTerminalStub({ name, prompt });
    handles.push(stub.handle);
    return stub;
  }

  afterAll(async () => {
    await Promise.all(handles.map((handle) => closeTerminal(handle)));
    await removeCreatedWorktrees();
  });

  it("is listed as a live terminal agent with a session id and its handle as address", async () => {
    const stub = await startStub("listed");

    const list = await onHarness<{ agents: AgentRow[] }>(["agent", "list"]);
    const ps = await onHarness(["worktree", "ps"]);

    recordEnvelope("agent-list-terminal", list);
    recordEnvelope("worktree-ps-terminal", ps);
    const row = requireResult(list).agents.find((a) => a.orcaSessionId === stub.orcaSessionId);
    expect(row).toMatchObject({ kind: "terminal", agent: STUB_AGENT });
    expect(LIVE_STATES).toContain(row?.state);
    const psRow = await findPsAgentRow((agent) => agent.address === stub.handle);
    expect(psRow?.orcaSessionId).toBe(stub.orcaSessionId);
  });

  it("gets only the pointer line, then Enter, for an orchestration message", async () => {
    const stub = await startStub("mail");
    await waitForProgramStatus(stub.handle, "idle");
    const before = await readStubRecords(stub.handle);
    const mail = { subject: uniqueName("pointer"), body: "BODY-MARKER: never typed" };

    const send = await sendMail(stub.handle, mail);

    recordEnvelope("orchestration-send-delivered", send);
    const warnings = requireResult(send).warnings.map((warning) => warning.code);
    expect(warnings).not.toContain("recipient_delivery_held");
    const pointer = pointerLine(stub.handle);
    const records = await waitForStubRecord(
      stub.handle,
      (record) => record.label === "prompt" && record.text === pointer.trim(),
      "the stub to submit the pointer line as a prompt",
    );
    expect(typedText(records.slice(before.length))).toBe(`${pointer}\r`);
    await waitForDelivery(stub.handle, mail.subject);
    recordEnvelope("orchestration-inbox-delivered", await readInbox(stub.handle));
  });

  it("holds a message during a permission prompt and delivers it once the stub is idle", async () => {
    const stub = await startStub("held", `please ${STUB_DIRECTIVES.permission}`);
    await waitForProgramStatus(stub.handle, "blocked");
    const mail = { subject: uniqueName("held"), body: "held body" };

    const send = await sendMail(stub.handle, mail);
    const heldInbox = await readInbox(stub.handle);

    recordEnvelope("orchestration-send-held", send);
    recordEnvelope("orchestration-inbox-held", heldInbox);
    expect(requireResult(send).warnings.map((w) => w.code)).toContain("recipient_delivery_held");
    const held = requireResult(heldInbox).messages.find((m) => m.subject === mail.subject);
    expect(held?.delivered_at).toBeNull();
    await answerPermission(stub.handle);
    await waitForDelivery(stub.handle, mail.subject);
    await waitForStubRecord(
      stub.handle,
      (record) => record.label === "prompt" && record.text === pointerLine(stub.handle).trim(),
      "the stub to submit the held pointer line after the prompt was answered",
    );
  });

  it("refuses a submitted terminal prompt while the stub waits on a permission prompt", async () => {
    const stub = await startStub("refused", `please ${STUB_DIRECTIVES.permission}`);
    await waitForProgramStatus(stub.handle, "blocked");

    const answer = await onHarness([
      "terminal",
      "send",
      `--terminal=${stub.handle}`,
      "--text=refused prompt",
      "--enter",
    ]);

    recordEnvelope("terminal-send-refused-at-permission", answer);
    expect(answer.envelope.ok).toBe(false);
    expect(answer.envelope.error?.code).toBe("agent_prompt_blocked");
    expect(answer.exitCode).not.toBe(0);
    expect(typedText(await readStubRecords(stub.handle))).not.toContain("refused prompt");
  });

  it("takes terminal send text with Enter as a prompt", async () => {
    const stub = await startStub("typed");
    await waitForProgramStatus(stub.handle, "idle");

    const answer = await onHarness([
      "terminal",
      "send",
      `--terminal=${stub.handle}`,
      "--text=hello from terminal send",
      "--enter",
    ]);

    recordEnvelope("terminal-send-submitted", answer);
    expect(answer.envelope.ok).toBe(true);
    await waitForStubRecord(
      stub.handle,
      (record) => record.label === "prompt" && record.text === "hello from terminal send",
      "the stub to receive the terminal send text as a prompt",
    );
    recordEnvelope(
      "terminal-read-stub-records",
      await onHarness(["terminal", "read", `--terminal=${stub.handle}`]),
    );
  });

  it("delivers a message to a busy stub, which submits it when its turn ends", async () => {
    const stub = await startStub("busy", `please ${STUB_DIRECTIVES.busy}`);
    await waitForProgramStatus(stub.handle, "working");
    const mail = { subject: uniqueName("busy"), body: "busy body" };

    const send = await sendMail(stub.handle, mail);

    expect(requireResult(send).warnings.map((w) => w.code)).not.toContain(
      "recipient_delivery_held",
    );
    await waitForStubRecord(
      stub.handle,
      (record) => record.label === "prompt" && record.text === pointerLine(stub.handle).trim(),
      "the busy stub to submit the pointer line",
    );
  });
});
