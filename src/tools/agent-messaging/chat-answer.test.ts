import { describe, expect, it } from "vitest";
import type {
  ApprovalBody,
  QuestionBody,
} from "../../policy/access/operations/chats/chat-reads.js";
import type { ChatPrompt } from "../../policy/access/operations/chats/pending-prompts.js";
import {
  APPROVAL_REFERENCE,
  approvalBody,
  promptQuestion,
  QUESTION_REFERENCE,
  questionBody,
  REPEATED_ID_APPROVAL_OPTIONS,
  REPEATED_ID_QUESTION_OPTIONS,
} from "../../test-support/gate/chat-fakes.js";
import { ToolError } from "../_shared/tool-error.js";
import { type ClientChatAnswer, planChatAnswer } from "./chat-answer.js";

const APPROVAL: ChatPrompt = {
  itemId: "item-a",
  revision: 1,
  isShortenedByOrca: false,
  body: approvalBody() as ApprovalBody,
};

/** A question prompt with the given body changes. */
function questionPrompt(overrides: Record<string, unknown> = {}): ChatPrompt {
  return {
    itemId: "item-q",
    revision: 1,
    isShortenedByOrca: false,
    body: questionBody(overrides) as QuestionBody,
  };
}

/** A prompt asking these questions. */
function asking(...questions: Record<string, unknown>[]): ChatPrompt {
  return questionPrompt({ questions });
}

/** The error a plan throws. */
function refusalOf(plan: () => unknown): ToolError {
  try {
    plan();
  } catch (error) {
    if (error instanceof ToolError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a refusal");
}

/** A question answer for the question prompt. */
function answering(...answers: ClientChatAnswer["answers"] & object): ClientChatAnswer {
  return { prompt: QUESTION_REFERENCE, answers };
}

describe("planChatAnswer for an approval", () => {
  it.each(["allow", "allowForSession", "deny"])("sends the offered option %s", (option) => {
    const plan = planChatAnswer(APPROVAL, { prompt: APPROVAL_REFERENCE, option }, undefined);

    expect(plan).toEqual({ kind: "approval", optionId: option });
  });

  it.each([
    [{ prompt: APPROVAL_REFERENCE, answers: [{ question: "q1", text: "yes" }] }, /takes `option`/],
    [{ prompt: APPROVAL_REFERENCE, option: "maybe" }, /offers no option with that id/],
  ])("refuses an answer that does not fit, sending nothing", (answer, message) => {
    const error = refusalOf(() => planChatAnswer(APPROVAL, answer, undefined));

    expect(error.details).toMatchObject({ code: "invalid_arguments", effect: "none" });
    expect(error.details.message).toMatch(message);
    expect(error.details.message).toMatch(/Nothing was sent\.$/);
  });

  it.each([
    ["person_only", /only a person/],
    ["not_shown_whole", /could not show all of this approval/],
    ["unknown_subject", /something this server does not show/],
  ] as const)(
    "refuses to allow an approval refused as %s, and says to answer it in Orca",
    (reason, message) => {
      const error = refusalOf(() =>
        planChatAnswer(APPROVAL, { prompt: APPROVAL_REFERENCE, option: "allowForSession" }, reason),
      );

      expect(error.details).toMatchObject({
        code: "person_required",
        effect: "none",
        retryable: false,
      });
      expect(error.details.message).toMatch(message);
      expect(error.details.message).toContain("Allow it in Orca, or refuse it here.");
    },
  );

  it.each(["allow", "deny"])(
    "answers %s on an approval whose options share an id with not_supported, saying to answer it in Orca",
    (option) => {
      const body = approvalBody({ options: REPEATED_ID_APPROVAL_OPTIONS }) as ApprovalBody;

      const error = refusalOf(() =>
        planChatAnswer({ ...APPROVAL, body }, { prompt: APPROVAL_REFERENCE, option }, undefined),
      );

      expect(error.details).toMatchObject({
        code: "not_supported",
        effect: "none",
        retryable: false,
      });
      expect(error.details.message).toMatch(/same id.*Answer it in Orca\. Nothing was sent\.$/);
    },
  );

  it("still refuses an approval this server will not allow", () => {
    const plan = planChatAnswer(
      APPROVAL,
      { prompt: APPROVAL_REFERENCE, option: "deny" },
      "person_only",
    );

    expect(plan).toEqual({ kind: "approval", optionId: "deny" });
  });
});

describe("planChatAnswer for a question", () => {
  it("answers a single question with `option`, with Orca's question id", () => {
    const plan = planChatAnswer(
      questionPrompt(),
      { prompt: QUESTION_REFERENCE, option: "q1:choice-2" },
      undefined,
    );

    expect(plan).toEqual({
      kind: "question",
      answers: [{ questionId: "q1", optionIds: ["q1:choice-2"] }],
    });
  });

  it("answers each question in the prompt's order, an unanswered skippable one empty", () => {
    const prompt = asking(promptQuestion(), promptQuestion({ id: "q2", multiSelect: true }));

    const plan = planChatAnswer(
      prompt,
      answering({ question: "q2", options: ["q1:choice-1", "q1:choice-2"], text: "and more" }),
      undefined,
    );

    expect(plan).toEqual({
      kind: "question",
      answers: [
        { questionId: "q1", optionIds: [] },
        { questionId: "q2", optionIds: ["q1:choice-1", "q1:choice-2"], other: "and more" },
      ],
    });
  });

  it("takes blank text where the question allows it", () => {
    const prompt = asking(promptQuestion({ freeTextInput: { allowEmpty: true } }));

    const plan = planChatAnswer(prompt, answering({ question: "q1", text: " " }), undefined);

    expect(plan).toEqual({
      kind: "question",
      answers: [{ questionId: "q1", optionIds: [], other: " " }],
    });
  });

  it.each([
    [
      "`option` for several questions",
      asking(promptQuestion(), promptQuestion({ id: "q2" })),
      { prompt: QUESTION_REFERENCE, option: "q1:choice-1" },
      /asks 2 questions/,
    ],
    [
      "a question twice",
      questionPrompt(),
      answering({ question: "q1" }, { question: "q1" }),
      /each question once/,
    ],
    [
      "a question it does not ask",
      questionPrompt(),
      answering({ question: "q9", options: ["q1:choice-1"] }),
      /asks no question with that id/,
    ],
    [
      "an option twice",
      questionPrompt(),
      answering({ question: "q1", options: ["q1:choice-1", "q1:choice-1"] }),
      /each option once/,
    ],
    [
      "an option it does not offer",
      questionPrompt(),
      answering({ question: "q1", options: ["q1:choice-9"] }),
      /offers no option with that id/,
    ],
    [
      "text for a question that takes none",
      asking(promptQuestion({ freeTextQuestionId: undefined })),
      answering({ question: "q1", text: "words" }),
      /takes no text/,
    ],
    ["blank text", questionPrompt(), answering({ question: "q1", text: "  " }), /blank/],
    ["no answer at all", questionPrompt(), answering({ question: "q1" }), /at least one question/],
    [
      "nothing for a question that cannot be skipped",
      asking(promptQuestion(), promptQuestion({ id: "q2", skippable: undefined })),
      answering({ question: "q1", options: ["q1:choice-1"] }),
      /cannot be skipped/,
    ],
    [
      "two answers to a single-choice question",
      questionPrompt(),
      answering({ question: "q1", options: ["q1:choice-1"], text: "and" }),
      /more than one/,
    ],
  ])("refuses %s, sending nothing", (_name, prompt, answer, message) => {
    const error = refusalOf(() => planChatAnswer(prompt, answer, undefined));

    expect(error.details).toMatchObject({ code: "invalid_arguments", effect: "none" });
    expect(error.details.message).toMatch(message);
  });

  it("refuses a question whose options share an id, whatever the answer, saying to answer it in Orca", () => {
    const prompt = asking(promptQuestion({ options: REPEATED_ID_QUESTION_OPTIONS }));

    const error = refusalOf(() =>
      planChatAnswer(prompt, answering({ question: "q1", options: ["q1:choice-3"] }), undefined),
    );

    expect(error.details).toMatchObject({ code: "not_supported", effect: "none" });
    expect(error.details.message).toMatch(/same id.*Answer it in Orca/);
  });

  it("answers questions that each offer an option with the same id", () => {
    const options = [{ id: "shared", label: "Yes" }];
    const prompt = asking(
      promptQuestion({ id: "q1", options }),
      promptQuestion({ id: "q2", options }),
    );

    const plan = planChatAnswer(
      prompt,
      answering({ question: "q1", options: ["shared"] }),
      undefined,
    );

    expect(plan).toEqual({
      kind: "question",
      answers: [
        { questionId: "q1", optionIds: ["shared"] },
        { questionId: "q2", optionIds: [] },
      ],
    });
  });

  it("refuses a prompt with more questions than this server answers, saying to answer it in Orca", () => {
    const questions = Array.from({ length: 5 }, (_value, index) =>
      promptQuestion({ id: `q${index}` }),
    );

    const error = refusalOf(() =>
      planChatAnswer(asking(...questions), answering({ question: "q0" }), undefined),
    );

    expect(error.details).toMatchObject({ code: "not_supported", effect: "none" });
    expect(error.details.message).toMatch(/asks 5 questions.*Answer it in Orca/);
  });
});
