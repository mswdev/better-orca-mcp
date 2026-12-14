import { describe, expect, it } from "vitest";
import {
  buildApprovalParams,
  buildQuestionParams,
  newOperationId,
  RESPOND_TO_APPROVAL_OPERATION,
  RESPOND_TO_QUESTION_OPERATION,
} from "./chat-answers.js";

/*
 * Test vectors computed with Orca's own host function, `computeAgentSessionPayloadFingerprint`
 * (`src/main/native-chat/agent-session-wire/operations/agent-session-payload-fingerprint.ts`), and
 * its client function, `structuredAgentSessionPayloadFingerprint`, at the pinned commit; both
 * agree. A change to the vendored function, or to how the fields are built here, fails these.
 */
const QUESTION_FINGERPRINT = "08661b6a79272461e761af2a16ef73348a7075dbfc0068f498350456ba1129c7";
const APPROVAL_FINGERPRINT = "1777f16e1606ca873ee6d2221dc15aa319f0053b816f15d81c6500a03f2553ca";
const OPERATION_ID = `1700000000000-${"a".repeat(32)}`;

describe("buildQuestionParams", () => {
  it("fingerprints the answer as Orca does, text and all", () => {
    const prompt = { sessionId: "session-1", itemId: "item-1", revision: 2, fence: 7 };
    const answers = [{ questionId: "q1", optionIds: ["option-1"], other: 'naïve ✓ "quoted"' }];

    const params = buildQuestionParams(prompt, answers, OPERATION_ID);

    expect(params).toEqual({
      envelope: {
        sessionId: "session-1",
        clientOperationId: OPERATION_ID,
        expectedRuntimeFence: 7,
        payloadFingerprint: QUESTION_FINGERPRINT,
      },
      itemId: "item-1",
      expectedRevision: 2,
      answers,
    });
    expect(RESPOND_TO_QUESTION_OPERATION.params.safeParse(params).success).toBe(true);
  });

  it("leaves out text the caller did not give", () => {
    const prompt = { sessionId: "session-1", itemId: "item-1", revision: 2, fence: null };

    const params = buildQuestionParams(prompt, [{ questionId: "q1", optionIds: ["option-1"] }]);

    expect(params.answers).toEqual([{ questionId: "q1", optionIds: ["option-1"] }]);
    expect(params.envelope.expectedRuntimeFence).toBeNull();
  });
});

describe("buildApprovalParams", () => {
  it("fingerprints the option as Orca does", () => {
    const prompt = { sessionId: "session-1", itemId: "item-2", revision: 1, fence: null };

    const params = buildApprovalParams(prompt, "allow", OPERATION_ID);

    expect(params.envelope.payloadFingerprint).toBe(APPROVAL_FINGERPRINT);
    expect(params).toMatchObject({ itemId: "item-2", expectedRevision: 1, optionId: "allow" });
    expect(RESPOND_TO_APPROVAL_OPERATION.params.safeParse(params).success).toBe(true);
  });

  it("gives each answer a fresh operation id in Orca's form", () => {
    const prompt = { sessionId: "session-1", itemId: "item-2", revision: 1, fence: null };

    const first = buildApprovalParams(prompt, "allow").envelope.clientOperationId;
    const second = buildApprovalParams(prompt, "allow").envelope.clientOperationId;

    expect(first).toMatch(/^\d{13}-[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
    expect(newOperationId()).toMatch(/^\d{13}-[0-9a-f]{32}$/);
  });
});

describe("the answer parameter schemas", () => {
  const envelope = {
    sessionId: "session-1",
    clientOperationId: OPERATION_ID,
    expectedRuntimeFence: null,
    payloadFingerprint: APPROVAL_FINGERPRINT,
  };

  it.each([
    ["decline words", { feedback: "no" }],
    ["files", { answers: [{ questionId: "q1", optionIds: [], attachments: ["a"] }] }],
    ["the packed option form", { optionId: "q1:option-1" }],
  ])("refuse a question's answer with %s", (_name, extra) => {
    const params = { envelope, itemId: "item-1", expectedRevision: 1, answers: [], ...extra };

    expect(RESPOND_TO_QUESTION_OPERATION.params.safeParse(params).success).toBe(false);
  });

  it("refuses an approval's answer with decline words", () => {
    const params = { envelope, itemId: "item-2", expectedRevision: 1, optionId: "deny" };

    const parsed = RESPOND_TO_APPROVAL_OPERATION.params.safeParse({ ...params, feedback: "no" });

    expect(parsed.success).toBe(false);
  });

  it("reads Orca's acceptance and its refusal, with the reason", () => {
    const refused = { ok: false, refusal: { code: "c", message: "m", details: { reason: "r" } } };

    const accepted = RESPOND_TO_APPROVAL_OPERATION.answer.parse({ ok: true, replayed: false });

    expect(accepted).toEqual({ ok: true, replayed: false });
    expect(RESPOND_TO_QUESTION_OPERATION.answer.parse(refused)).toEqual({
      ok: false,
      refusal: { code: "c", details: { reason: "r" } },
    });
  });
});
