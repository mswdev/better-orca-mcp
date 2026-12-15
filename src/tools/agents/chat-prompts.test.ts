import { afterEach, describe, expect, it } from "vitest";
import type { PolicyCall, PolicyExecution, PolicyGate } from "../../policy/gate.js";
import { recordedAgentRows } from "../../test-support/agents/recorded-answers.js";
import { agentGate } from "../../test-support/gate/agent-gate.js";
import {
  APPROVAL_ITEM_ID,
  APPROVAL_REFERENCE,
  approvalBody,
  type ChatAnswers,
  chatGateAnswer,
  historyAnswer,
  itemAnswer,
  QUESTION_ITEM_ID,
  questionBody,
} from "../../test-support/gate/chat-fakes.js";
import {
  FakeTargetRegistry,
  failed,
  pairedTarget,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import { connectToolClient, type ToolClient } from "../../test-support/gate/tool-client.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { MAX_PENDING_PROMPTS_SHOWN, withoutLastPrompt } from "./chat-prompts.js";
import { ORCA_AGENT_READ_TOOL, ORCA_AGENT_READ_TOOL_NAME } from "./orca-agent-read.js";

const ALPHA = new FakeTargetRegistry([pairedTarget("alpha")]);
const [RECORDED_CHAT] = recordedAgentRows("agent-list-chat-failed") as Record<string, unknown>[];
const CHAT_SESSION = String(RECORDED_CHAT?.orcaSessionId);
const CHAT_REFERENCE = `s.${CHAT_SESSION}`;
/** A conversation of some entries, each with text. */
const CONVERSATION = {
  orcaSessionId: CHAT_SESSION,
  kind: "chat",
  source: "chat",
  limited: false,
  entries: Array.from({ length: 20 }, (_unused, index) => ({
    kind: "message",
    role: "user",
    text: `${index} ${"z".repeat(200)}`,
  })),
};
/** The conversation as the tool shows it once every entry was left out. */
const CONVERSATION_OUTPUT = { source: "chat", limited: false, entries: [] };
const BOTH_PENDING: ChatAnswers = {
  history: historyAnswer([APPROVAL_ITEM_ID, QUESTION_ITEM_ID]),
  items: {
    [APPROVAL_ITEM_ID]: itemAnswer(APPROVAL_ITEM_ID, approvalBody()),
    [QUESTION_ITEM_ID]: itemAnswer(QUESTION_ITEM_ID, questionBody()),
  },
};
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** A gate listing the chat in Orca's state, its conversation, and its prompts as given. */
function chatReadGate(orcaState: string, answers: ChatAnswers = BOTH_PENDING) {
  const chat = chatGateAnswer(answers);
  const promptAnswer = (call: PolicyCall) => chat(call) as PolicyExecution;
  return agentGate({
    alpha: {
      agents: [{ ...RECORDED_CHAT, state: orcaState }],
      overrides: {
        "agent read": (call) => succeeded(call, CONVERSATION),
        "agentSession.history": promptAnswer,
        "agentSession.item": promptAnswer,
      },
    },
  });
}

/** Reads the chat at observe. */
async function readChat(gate: PolicyGate, variables: Record<string, string> = {}) {
  const connection = await connectToolClient({
    tools: [ORCA_AGENT_READ_TOOL],
    gate,
    targets: ALPHA,
    variables,
    tier: "observe",
  });
  opened.push(connection);
  const result = await connection.client.callTool({
    name: ORCA_AGENT_READ_TOOL_NAME,
    arguments: { target: "alpha", agent: CHAT_REFERENCE },
  });
  return { result, output: result.structuredContent as Record<string, unknown> };
}

describe("orca_agent_read for a chat waiting for a person", () => {
  it("shows each pending prompt after the conversation, read at observe", async () => {
    const gate = chatReadGate("blocked");

    const { output } = await readChat(gate);

    expect(output.pendingPrompts).toMatchObject([
      { prompt: APPROVAL_REFERENCE, kind: "approval", untrusted: { title: "Allow Bash?" } },
      { kind: "question", questions: [{ untrusted: { id: "q1" } }] },
    ]);
    expect(output).not.toHaveProperty("pendingPromptsNotShown");
    expect(output.conversation).toMatchObject({ source: "chat" });
  });

  it("shows a multi-line approval's lines, as an escaped line feed in the text copy", async () => {
    const detail = '{\n  "command": "touch stub-agent-file"\n}';
    const multiLine: ChatAnswers = {
      history: historyAnswer([APPROVAL_ITEM_ID]),
      items: {
        [APPROVAL_ITEM_ID]: itemAnswer(
          APPROVAL_ITEM_ID,
          approvalBody({ description: "Creates a file\r\nin the project", detail }),
        ),
      },
    };

    const { result, output } = await readChat(chatReadGate("blocked", multiLine));

    const [prompt] = output.pendingPrompts as Record<string, unknown>[];
    expect(prompt).not.toHaveProperty("allowRefused");
    expect(prompt?.untrusted).toMatchObject({
      detail,
      description: "Creates a file\uFFFD\nin the project",
    });
    const [text] = result.content as { type: string; text: string }[];
    expect(text?.text).not.toMatch(/[\n\r]/);
    expect(text?.text).toContain('"detail":"{\\n  \\"command\\"');
    expect(JSON.parse(text?.text ?? "")).toEqual(output);
  });

  it("shows prompts that are still pending, at most its bound, and counts the rest", async () => {
    const ids = Array.from(
      { length: MAX_PENDING_PROMPTS_SHOWN + 2 },
      (_v, index) => `item-${index}`,
    );
    const items = Object.fromEntries(ids.map((id) => [id, itemAnswer(id, approvalBody())]));
    const gate = chatReadGate("waiting", {
      history: historyAnswer(ids),
      items: { ...items, "item-0": { item: null } },
    });

    const { output } = await readChat(gate);

    expect(output.pendingPrompts).toHaveLength(MAX_PENDING_PROMPTS_SHOWN - 1);
    expect(output.pendingPromptsNotShown).toBe(2);
  });

  it.each([
    ["the pending ids", { history: () => failed("timeout") }, "timeout"],
    [
      "a prompt",
      { ...BOTH_PENDING, items: { [APPROVAL_ITEM_ID]: { item: { kind: "broken" } } } },
      "unexpected_answer",
    ],
    ["an Orca that does not list them", { history: historyAnswer(undefined) }, "not_supported"],
  ])("keeps the conversation and says why when %s cannot be read", async (_name, answers, code) => {
    const gate = chatReadGate("blocked", answers as ChatAnswers);

    const { result, output } = await readChat(gate);

    expect(result.isError).toBeFalsy();
    expect(output.pendingPromptsError).toMatchObject({ code });
    expect(output.pendingPromptsError).not.toHaveProperty("target");
    expect(output).not.toHaveProperty("pendingPrompts");
    expect(output.conversation).toMatchObject({ source: "chat" });
  });

  it("reads no prompts for a chat that waits for nobody", async () => {
    const gate = chatReadGate("done");

    const { output } = await readChat(gate);

    expect(output).not.toHaveProperty("pendingPrompts");
    expect(gate.calls.map((call) => call.operation.name)).not.toContain("agentSession.history");
  });

  it("drops conversation entries first, then prompts from the last, to fit the output limit", async () => {
    const { output: whole } = await readChat(chatReadGate("blocked"));
    const [first] = whole.pendingPrompts as unknown[];
    const conversation = { ...CONVERSATION_OUTPUT, olderEntriesNotShown: 20 };
    const oneShown = { ...whole, conversation, pendingPrompts: [first], pendingPromptsNotShown: 1 };
    const limit = resultBytes(toolResult(oneShown));

    const { result, output } = await readChat(chatReadGate("blocked"), {
      ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limit),
    });

    expect(result.isError).toBeFalsy();
    expect(output).toEqual(oneShown);
  });

  it("says so when not even one prompt fits", async () => {
    const { output } = await readChat(chatReadGate("blocked"), {
      ORCA_MCP_OUTPUT_LIMIT_BYTES: "1500",
    });

    expect(output).not.toHaveProperty("pendingPrompts");
    expect(output.pendingPromptsError).toMatchObject({ code: "not_supported" });
  });
});

describe("withoutLastPrompt", () => {
  const view = { kind: "question" as const, questions: [] };

  it("has nothing to drop when no prompt is shown", () => {
    expect(withoutLastPrompt({})).toBeUndefined();
    expect(
      withoutLastPrompt({ pendingPromptsError: { code: "timeout", message: "m" } }),
    ).toBeUndefined();
  });

  it("counts a dropped prompt as not shown", () => {
    const fields = { pendingPrompts: [view, view], pendingPromptsNotShown: 3 };

    expect(withoutLastPrompt(fields)).toEqual({
      pendingPrompts: [view],
      pendingPromptsNotShown: 4,
    });
  });

  it("replaces the last prompt with an error saying to answer it in Orca", () => {
    expect(withoutLastPrompt({ pendingPrompts: [view] })).toMatchObject({
      pendingPromptsError: {
        code: "not_supported",
        message: expect.stringMatching(/answer it in Orca/),
      },
    });
  });
});
