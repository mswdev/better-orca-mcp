import { afterAll, describe, expect, it } from "vitest";
import { recordEnvelope } from "./envelope-recorder.js";
import { type HarnessAnswer, onHarness, requireResult } from "./harness-client.js";
import {
  type AgentRow,
  launchChatStub,
  STUB_AGENT,
  STUB_DIRECTIVES,
  waitForAgentRow,
} from "./stub-agents.js";
import { removeCreatedWorktrees } from "./workspace-cleanup.js";

/** Exit code of `agent wait` when its timeout ran out (`orca agent wait --help`). */
const WAIT_TIMED_OUT_EXIT_CODE = 2;
/** Seconds `agent wait` may take for a turn the stub ends at once. */
const WAIT_FOR_DONE_SECONDS = 30;
/** Seconds `agent wait` waits on a turn that is blocked on the person: short, since it times out. */
const WAIT_ON_BLOCKED_SECONDS = 2;

/** The receipt `agent send` returns. */
interface SendReceipt {
  receipt: { requestId: string; orcaSessionId?: string };
}

/** What `agent wait` returns. */
interface WaitResult {
  requestId: string;
  status: string;
  outcome?: string;
  blockedOn?: string;
}

/** Sends a chat message; each call is its own CLI process. */
function sendToChat(sessionId: string, text: string): Promise<HarnessAnswer<SendReceipt>> {
  return onHarness<SendReceipt>(["agent", "send", sessionId, text]);
}

/** Waits on one request in a new CLI process, apart from the one that sent it. */
function waitOnRequest(requestId: string, seconds: number): Promise<HarnessAnswer<WaitResult>> {
  return onHarness<WaitResult>(["agent", "wait", requestId, `--timeout=${seconds}`]);
}

describe("chat stub agent", () => {
  afterAll(async () => {
    await removeCreatedWorktrees();
  });

  it("is listed as a chat agent", async () => {
    const chat = await launchChatStub({ name: "chat-listed", prompt: "hello chat" });

    const list = await onHarness<{ agents: AgentRow[] }>(["agent", "list"]);

    recordEnvelope("agent-list-chat", list);
    const row = requireResult(list).agents.find((a) => a.orcaSessionId === chat.sessionId);
    expect(row).toMatchObject({ kind: "chat", agent: STUB_AGENT, state: "done" });
    expect(row?.lastAssistantMessage).toBe("Stub reply: hello chat");
  });

  it("accepts a message, finishes the turn for a separate wait, and reads back as chat", async () => {
    const chat = await launchChatStub({ name: "chat-turn" });

    const send = await sendToChat(chat.sessionId, "second chat message");
    const wait = await waitOnRequest(requireResult(send).receipt.requestId, WAIT_FOR_DONE_SECONDS);
    const read = await onHarness(["agent", "read", chat.sessionId]);

    recordEnvelope("agent-send-accepted", send);
    recordEnvelope("agent-wait-done", wait);
    recordEnvelope("agent-read-chat", read);
    expect(requireResult(wait)).toMatchObject({ status: "done", outcome: "success" });
    expect(wait.exitCode).toBe(0);
    expect(requireResult(read)).toMatchObject({ source: "chat", kind: "chat" });
    expect(JSON.stringify(requireResult(read))).toContain("Stub reply: second chat message");
  });

  it.each([
    { directive: STUB_DIRECTIVES.question, blockedOn: "question", state: "waiting" },
    { directive: STUB_DIRECTIVES.permission, blockedOn: "permission", state: "blocked" },
  ])("times out a wait with blockedOn $blockedOn while the stub asks", async (scenario) => {
    // One chat per blocked scenario: a chat that is still blocked queues the next message.
    const chat = await launchChatStub({ name: `chat-${scenario.blockedOn}` });
    const send = await sendToChat(chat.sessionId, `please ${scenario.directive}`);
    await waitForAgentRow(chat.sessionId, scenario.state);

    const wait = await waitOnRequest(
      requireResult(send).receipt.requestId,
      WAIT_ON_BLOCKED_SECONDS,
    );

    recordEnvelope(`agent-wait-blocked-on-${scenario.blockedOn}`, wait);
    expect(requireResult(wait)).toMatchObject({
      status: "timed_out",
      blockedOn: scenario.blockedOn,
    });
    expect(wait.exitCode).toBe(WAIT_TIMED_OUT_EXIT_CODE);
  });
});
