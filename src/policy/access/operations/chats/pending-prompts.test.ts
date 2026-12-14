import { describe, expect, it } from "vitest";
import { CHAT_SESSION_ID } from "../../../../test-support/gate/agent-fakes.js";
import {
  APPROVAL_ITEM_ID,
  approvalBody,
  type ChatAnswers,
  chatGateAnswer,
  historyAnswer,
  itemAnswer,
  QUESTION_ITEM_ID,
  questionBody,
} from "../../../../test-support/gate/chat-fakes.js";
import {
  denied,
  FakePolicyGate,
  pairedTarget,
  stdioAuth,
} from "../../../../test-support/gate/gate-fakes.js";
import type { GatedCaller } from "../../gated-call.js";
import { readPendingPrompt, readPendingPromptIds } from "./pending-prompts.js";

const TIMEOUT_MS = 2500;
const SCOPE = { target: pairedTarget("alpha"), sessionId: CHAT_SESSION_ID, timeoutMs: TIMEOUT_MS };

/** A caller whose gate serves a fake chat. */
function chatCaller(answers: ChatAnswers): { caller: GatedCaller; gate: FakePolicyGate } {
  const gate = new FakePolicyGate(chatGateAnswer(answers));
  return { caller: { gate, auth: stdioAuth(), mode: "stdio", tool: "test_tool" }, gate };
}

describe("readPendingPromptIds", () => {
  it("reads the chat's newest page and keeps its fence and pending prompts", async () => {
    const { caller, gate } = chatCaller({ history: historyAnswer([APPROVAL_ITEM_ID]) });

    const outcome = await readPendingPromptIds(caller, SCOPE);

    expect(outcome).toMatchObject({
      status: "succeeded",
      answer: { fence: 1, itemIds: [APPROVAL_ITEM_ID] },
    });
    expect(gate.calls[0]).toMatchObject({
      args: { kind: "rpc", params: { sessionId: CHAT_SESSION_ID, direction: "tail", limit: 1 } },
      options: { timeoutMs: TIMEOUT_MS },
    });
  });

  it("gives a null fence when Orca gives none", async () => {
    const { caller } = chatCaller({ history: historyAnswer([], null) });

    const outcome = await readPendingPromptIds(caller, { ...SCOPE, timeoutMs: undefined });

    expect(outcome).toMatchObject({ answer: { fence: null, itemIds: [] } });
  });

  it("refuses an Orca that does not report a chat's pending prompts", async () => {
    const { caller } = chatCaller({ history: historyAnswer(undefined) });

    const outcome = await readPendingPromptIds(caller, SCOPE);

    expect(outcome).toMatchObject({
      status: "failed",
      target: "alpha",
      failure: { code: "not_supported", retryable: false },
    });
  });

  it("passes a denial on", async () => {
    const { caller } = chatCaller({ history: () => denied("tier") });

    expect(await readPendingPromptIds(caller, SCOPE)).toMatchObject({ status: "denied" });
  });
});

describe("readPendingPrompt", () => {
  it("reads a pending approval with Orca's id and revision", async () => {
    const items = {
      [APPROVAL_ITEM_ID]: itemAnswer(APPROVAL_ITEM_ID, approvalBody(), { revision: 3 }),
    };
    const { caller, gate } = chatCaller({ history: historyAnswer([]), items });

    const outcome = await readPendingPrompt(caller, SCOPE, APPROVAL_ITEM_ID);

    expect(outcome).toMatchObject({
      status: "succeeded",
      answer: {
        itemId: APPROVAL_ITEM_ID,
        revision: 3,
        isShortenedByOrca: false,
        body: { kind: "approval" },
      },
    });
    expect(gate.calls[0]?.args).toEqual({
      kind: "rpc",
      params: { sessionId: CHAT_SESSION_ID, itemId: APPROVAL_ITEM_ID },
    });
  });

  it("says when Orca cut the prompt's text", async () => {
    const items = {
      [QUESTION_ITEM_ID]: itemAnswer(QUESTION_ITEM_ID, questionBody(), { shortened: true }),
    };
    const { caller } = chatCaller({ history: historyAnswer([]), items });

    const outcome = await readPendingPrompt(
      caller,
      { ...SCOPE, timeoutMs: undefined },
      QUESTION_ITEM_ID,
    );

    expect(outcome).toMatchObject({
      answer: { isShortenedByOrca: true, body: { kind: "question" } },
    });
  });

  it.each([
    ["a missing item", undefined],
    ["an entry that is no prompt", itemAnswer("other", { kind: "message", role: "assistant" })],
    [
      "an answered prompt",
      itemAnswer("other", approvalBody({ resolution: { state: "resolved" } })),
    ],
  ])("gives no prompt for %s", async (_name, item) => {
    const items: Record<string, Record<string, unknown>> = item === undefined
      ? {}
      : { other: item };
    const { caller } = chatCaller({ history: historyAnswer([]), items });

    const outcome = await readPendingPrompt(caller, SCOPE, "other");

    expect(outcome).toEqual(expect.objectContaining({ status: "succeeded", answer: undefined }));
  });

  it("reports an item outside the schema as unexpected", async () => {
    const items = { other: itemAnswer("other", approvalBody({ declineFeedback: "words" })) };
    const { caller } = chatCaller({ history: historyAnswer([]), items });

    const outcome = await readPendingPrompt(caller, SCOPE, "other");

    expect(outcome).toMatchObject({ status: "failed", failure: { code: "unexpected_answer" } });
  });
});
