/**
 * Container integration tests for orca_agent_read and orca_agent_respond on a chat's prompts,
 * through the built entry point, a real MCP client and the native backend, against the harness
 * server's chat stub. The `full` and `message` servers run over HTTP, the `observe` server over
 * stdio. Every worktree a test starts is removed after the file.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildApprovalParams,
  buildQuestionParams,
} from "../../policy/access/operations/chats/chat-answers.js";
import { parsePromptReference } from "../../policy/access/operations/chats/prompt-view.js";
import { waitFor } from "../../test-support/_shared/wait-for.js";
import { onHarness, requireResult } from "../../test-support/agents/harness-client.js";
import {
  launchChatStub,
  STUB_DIRECTIVES,
  waitForAgentRow,
} from "../../test-support/agents/stub-agents.js";
import { removeCreatedWorktrees } from "../../test-support/agents/workspace-cleanup.js";
import { HARNESS_ENVIRONMENT_NAME } from "../../test-support/orca-cli.js";
import {
  auditText,
  connectHttpClient,
  freshDataDirectory,
  randomBearerToken,
  serverVariables,
  settledAuditText,
  startHttpServer,
} from "../../test-support/server/server-process.js";
import {
  callTool,
  refusedOperations,
  startToolServer,
  type ToolServer,
} from "../../test-support/server/tool-server.js";

/** Text a test answers with, which no audit record or log line may hold. */
const ANSWER_TEXT_MARKER = "ANSWER-TEXT-MARKER-7f3a";
/** What the stub says once Orca has answered its request. */
const STUB_ANSWERED = "Stub answered: the request was";
/** How long a refused answer is given to have reached the stub before the chat is read. */
const SETTLE_MS = 1500;
const APPROVE_OPERATION = "rpc:agentSession.respondToApproval";
const QUESTION_OPERATION = "rpc:agentSession.respondToQuestion";

/** One option of a pending prompt, as orca_agent_read shows it. */
interface OptionView {
  intent?: string;
  untrusted: { id?: string; label: string };
}

/** A pending prompt, as orca_agent_read shows it. */
interface PromptView {
  prompt: string;
  kind: "approval" | "question";
  allowRefused?: string;
  options?: OptionView[];
  questions?: { takesText: boolean; options: OptionView[]; untrusted: { id: string } }[];
  untrusted: Record<string, string>;
}

/** A server with a connected client, and its log when it runs over HTTP. */
interface TestServer extends ToolServer {
  logText(): string;
}

/** The server over HTTP at a tier, keeping its log lines. */
async function startLoggedHttpServer(tier: "full" | "message"): Promise<TestServer> {
  const data = freshDataDirectory();
  const token = randomBearerToken();
  const variables = { ORCA_MCP_TIER: tier, MCP_HTTP_BEARER_TOKEN: token };
  const http = await startHttpServer(serverVariables(data.path, variables));
  const connection = await connectHttpClient(http.url, token);
  const close = async () => {
    await connection.close();
    await http.stop();
    data.remove();
  };
  return { client: connection.client, dataPath: data.path, logText: () => http.logText(), close };
}

/** A pause. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

/** A new chat whose stub asks, and its agent reference once Orca lists it as asking. */
async function askingChat(name: string, directive: string, state: string) {
  const chat = await launchChatStub({ name });
  requireResult(await onHarness(["agent", "send", chat.sessionId, `please ${directive}`]));
  await waitForAgentRow(chat.sessionId, state);
  return { sessionId: chat.sessionId, agent: `s.${chat.sessionId}` };
}

/** The chat's first pending prompt, as the tool shows it at that server's tier. */
function pendingPrompt(server: ToolServer, agent: string): Promise<PromptView> {
  return waitFor(
    async () => {
      const read = await callTool<{ pendingPrompts?: PromptView[] }>(
        server.client,
        "orca_agent_read",
        { target: HARNESS_ENVIRONMENT_NAME, agent },
      );
      return read.output?.pendingPrompts?.[0];
    },
    { waitingFor: `orca_agent_read to show a pending prompt for ${agent}` },
  );
}

/** Answers a prompt through the tool. */
function respond(server: ToolServer, agent: string, answer: Record<string, unknown>) {
  return callTool(server.client, "orca_agent_respond", {
    target: HARNESS_ENVIRONMENT_NAME,
    agent,
    ...answer,
  });
}

/** The approval option with an intent, by its id. */
function optionId(prompt: PromptView, intent: string): string {
  const option = prompt.options?.find((candidate) => candidate.intent === intent);
  if (option?.untrusted.id === undefined) {
    throw new Error(`the approval offers no ${intent} option`);
  }
  return option.untrusted.id;
}

/** The chat's conversation as text, from the CLI. */
async function chatText(sessionId: string): Promise<string> {
  return JSON.stringify(requireResult(await onHarness(["agent", "read", sessionId])));
}

/** Waits until the stub says it was answered, and returns the chat's text. */
function waitForStubAnswer(sessionId: string): Promise<string> {
  return waitFor(
    async () => {
      const text = await chatText(sessionId);
      return text.includes(STUB_ANSWERED) ? text : undefined;
    },
    { waitingFor: `the stub in ${sessionId} to report Orca's answer` },
  );
}

/** How often the stub said it was answered. */
function answerCount(text: string): number {
  return text.split(STUB_ANSWERED).length - 1;
}

describe("a chat's prompts through orca_agent_read and orca_agent_respond", () => {
  let full: TestServer;
  let message: TestServer;
  let observe: ToolServer;

  beforeAll(async () => {
    [full, message, observe] = await Promise.all([
      startLoggedHttpServer("full"),
      startLoggedHttpServer("message"),
      startToolServer("stdio", "observe"),
    ]);
  });

  afterAll(async () => {
    await Promise.all([full?.close(), message?.close(), observe?.close()]);
    await removeCreatedWorktrees();
  });

  it("shows a pending multi-line approval with its line feeds; allowing it at full over HTTP lets the stub go on, once", async () => {
    const { sessionId, agent } = await askingChat(
      "cr-allow",
      STUB_DIRECTIVES.permission,
      "blocked",
    );
    const prompt = await pendingPrompt(full, agent);
    const answer = { prompt: prompt.prompt, option: optionId(prompt, "allow_once") };

    const answered = await respond(full, agent, answer);
    const text = await waitForStubAnswer(sessionId);
    const late = await respond(full, agent, answer);
    await settle();

    expect(prompt).toMatchObject({ kind: "approval" });
    expect(prompt.allowRefused).toBeUndefined();
    // Orca writes a tool's input as indented JSON over several lines; the view keeps its line feeds.
    expect(prompt.untrusted.detail).toContain("\n");
    expect(prompt.untrusted.detail).not.toContain("\uFFFD");
    expect(answered.isError).toBe(false);
    expect(answered.output).toMatchObject({
      prompt: "permission",
      sent: { option: answer.option },
    });
    expect(text).toContain(`${STUB_ANSWERED} allowed.`);
    expect(late.error).toMatchObject({ effect: "none" });
    expect(["agent_not_waiting", "prompt_changed"]).toContain(late.error.code);
    expect(answerCount(await chatText(sessionId))).toBe(1);
  });

  it("refuses an approval with its reject option, and the stub reports the refusal", async () => {
    const { sessionId, agent } = await askingChat("cr-deny", STUB_DIRECTIVES.permission, "blocked");
    const prompt = await pendingPrompt(full, agent);

    const answered = await respond(full, agent, {
      prompt: prompt.prompt,
      option: optionId(prompt, "reject_once"),
    });

    expect(answered.isError).toBe(false);
    expect(await waitForStubAnswer(sessionId)).toContain(`${STUB_ANSWERED} refused.`);
  });

  it("lets a message-tier caller answer a question with an option and text", async () => {
    const { sessionId, agent } = await askingChat(
      "cr-question",
      STUB_DIRECTIVES.question,
      "waiting",
    );
    const prompt = await pendingPrompt(message, agent);
    const [question] = prompt.questions ?? [];
    const second = question.options.find((option) => option.untrusted.label === "Second");

    const answered = await respond(message, agent, {
      prompt: prompt.prompt,
      option: second?.untrusted.id,
    });
    const text = await waitForStubAnswer(sessionId);

    expect(answered.isError).toBe(false);
    expect(answered.output).toMatchObject({ prompt: "question" });
    expect(text).toContain("Second");
    expect(auditText(message.dataPath)).toContain(QUESTION_OPERATION);
  });

  it("sends a question's text to the agent, never to the audit log or a log line", async () => {
    const { sessionId, agent } = await askingChat("cr-text", STUB_DIRECTIVES.question, "waiting");
    const prompt = await pendingPrompt(message, agent);
    const [question] = prompt.questions ?? [];

    const answered = await respond(message, agent, {
      prompt: prompt.prompt,
      answers: [{ question: question.untrusted.id, text: ANSWER_TEXT_MARKER }],
    });

    expect(question.takesText).toBe(true);
    expect(answered.isError).toBe(false);
    expect(await waitForStubAnswer(sessionId)).toContain(ANSWER_TEXT_MARKER);
    expect(await settledAuditText(message.dataPath)).not.toContain(ANSWER_TEXT_MARKER);
    expect(message.logText()).not.toContain(ANSWER_TEXT_MARKER);
  });

  it("denies an approval at message and both answers at observe, audited, with nothing sent", async () => {
    const approval = await askingChat("cr-tiers-a", STUB_DIRECTIVES.permission, "blocked");
    const question = await askingChat("cr-tiers-q", STUB_DIRECTIVES.question, "waiting");
    const approvalPrompt = await pendingPrompt(message, approval.agent);
    const questionPrompt = await pendingPrompt(observe, question.agent);
    const allow = { prompt: approvalPrompt.prompt, option: optionId(approvalPrompt, "allow_once") };
    const firstOption = questionPrompt.questions?.[0]?.options[0]?.untrusted.id;

    const atMessage = await respond(message, approval.agent, allow);
    const atObserveApproval = await respond(observe, approval.agent, allow);
    const atObserveQuestion = await respond(observe, question.agent, {
      prompt: questionPrompt.prompt,
      option: firstOption,
    });
    await settle();

    for (const refused of [atMessage, atObserveApproval, atObserveQuestion]) {
      expect(refused.error).toMatchObject({ code: "policy_denied", effect: "none" });
    }
    expect(refusedOperations(message.dataPath)).toContain(APPROVE_OPERATION);
    expect(refusedOperations(observe.dataPath)).toEqual([APPROVE_OPERATION, QUESTION_OPERATION]);
    expect(answerCount(await chatText(approval.sessionId))).toBe(0);
    expect(answerCount(await chatText(question.sessionId))).toBe(0);
  });

  it("has Orca refuse a question's answer sent for an approval, and the stub waits on", async () => {
    const { sessionId, agent } = await askingChat(
      "cr-cross",
      STUB_DIRECTIVES.permission,
      "blocked",
    );
    const prompt = await pendingPrompt(full, agent);
    const named = parsePromptReference(prompt.prompt);
    const history = await callTool<{ untrusted?: { page?: { fence?: number } } }>(
      full.client,
      "orca_run_read",
      {
        target: HARNESS_ENVIRONMENT_NAME,
        operation: "rpc:agentSession.history",
        params: { sessionId, direction: "tail", limit: 1 },
      },
    );
    const fence = history.output?.untrusted?.page?.fence ?? null;
    const params = buildQuestionParams(
      { sessionId, itemId: named?.itemId ?? "", revision: named?.revision ?? 0, fence },
      [{ questionId: "q1", optionIds: [optionId(prompt, "allow_once")] }],
    );

    const written = await callTool(full.client, "orca_run_write", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: QUESTION_OPERATION,
      params,
    });
    await settle();

    expect(fence).not.toBeNull();
    expect(JSON.stringify(written)).toContain("promptGone");
    expect(answerCount(await chatText(sessionId))).toBe(0);
    expect((await pendingPrompt(full, agent)).prompt).toBe(prompt.prompt);
  });

  it("refuses an approval's answer through orca_run_write at full, naming the tool, and the stub waits on", async () => {
    const { sessionId, agent } = await askingChat(
      "cr-direct",
      STUB_DIRECTIVES.permission,
      "blocked",
    );
    const prompt = await pendingPrompt(full, agent);
    const named = parsePromptReference(prompt.prompt);
    const params = buildApprovalParams(
      { sessionId, itemId: named?.itemId ?? "", revision: named?.revision ?? 0, fence: 1 },
      optionId(prompt, "allow_once"),
    );

    const written = await callTool(full.client, "orca_run_write", {
      target: HARNESS_ENVIRONMENT_NAME,
      operation: APPROVE_OPERATION,
      params,
    });
    await settle();

    expect(written.error).toMatchObject({ code: "policy_denied", reason: "tool_only_method" });
    expect(String(written.error.message)).toContain("Call orca_agent_respond instead.");
    expect(refusedOperations(full.dataPath)).toContain(APPROVE_OPERATION);
    expect(answerCount(await chatText(sessionId))).toBe(0);
    expect((await pendingPrompt(full, agent)).prompt).toBe(prompt.prompt);
  });
});
