import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { OrcaBackendError } from "../errors.js";
import {
  ANSWER_CANCELLED_MESSAGE,
  ANSWER_MEMORY_FULL_MESSAGE,
  ANSWER_TEXT_LIMITS,
  ANSWER_TOO_LARGE_MESSAGE,
  answerCancelledError,
  answerMemoryFullError,
  answerTooLargeError,
  isAnswerCancelledError,
  MAX_ANSWER_BYTES,
  measureAnswer,
  PAIRED_ANSWER_TEXT_LIMITS,
  REPLY_TOO_LARGE_CODE,
} from "./answer-limits.js";

const CALL = {
  target: parseTargetName("harness"),
  operation: parseOperationAddress("cli:worktree list"),
};

describe("answerTooLargeError", () => {
  it("is internal, carries Orca's reply_too_large code and says the call ran", () => {
    const error = answerTooLargeError(CALL);

    expect(error).toMatchObject({
      code: "internal",
      orcaCode: REPLY_TOO_LARGE_CODE,
      message: ANSWER_TOO_LARGE_MESSAGE,
      target: CALL.target,
      operation: CALL.operation,
    });
    expect(error.message).toContain("Orca ran the call");
    expect(error.message).toContain("it has taken effect");
  });
});

describe("answerMemoryFullError", () => {
  it("is internal and not retryable, says the call ran, and never says it was not started", () => {
    const error = answerMemoryFullError(CALL);

    expect(error).toMatchObject({
      code: "internal",
      orcaCode: REPLY_TOO_LARGE_CODE,
      message: ANSWER_MEMORY_FULL_MESSAGE,
      retryable: false,
      target: CALL.target,
      operation: CALL.operation,
    });
    expect(error.serverNeverStarted).not.toBe(true);
    expect(error.message).toContain("Orca ran the call");
    expect(error.message).toContain("memory for answers was full");
    expect(error.message).toContain("check before you retry it");
    expect(error.message).toContain("ask again when the server is less busy, or ask for less");
  });
});

describe("measureAnswer", () => {
  it("returns the UTF-8 length of a result within the limit", () => {
    expect(measureAnswer('"é"', CALL)).toBe(4);
  });

  it("refuses a result whose UTF-8 is over the limit, though its characters are not", () => {
    const text = "é".repeat(MAX_ANSWER_BYTES / 2 + 1);

    expect(() => measureAnswer(text, CALL)).toThrow(ANSWER_TOO_LARGE_MESSAGE);
  });
});

describe("the answer limits", () => {
  it("keep a paired runtime's answer to Orca's own limits, with this server's line breaks", () => {
    expect(PAIRED_ANSWER_TEXT_LIMITS).toEqual({
      maxTokens: 256 * 1024,
      maxDepth: 64,
      maxTokensWithLineBreaks: ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks,
    });
  });
});

describe("answerCancelledError", () => {
  it("is cancelled, not retryable, and says the call ran", () => {
    const error = answerCancelledError(CALL);

    expect(error).toMatchObject({
      code: "cancelled",
      retryable: false,
      message: ANSWER_CANCELLED_MESSAGE,
      target: CALL.target,
      operation: CALL.operation,
    });
    expect(error.message).toContain("Orca ran the call");
  });

  it("is told apart from any other error", () => {
    const other = new OrcaBackendError({ code: "cancelled", operation: CALL.operation });

    expect(isAnswerCancelledError(answerCancelledError(CALL))).toBe(true);
    expect(isAnswerCancelledError(other)).toBe(false);
    expect(isAnswerCancelledError(answerTooLargeError(CALL))).toBe(false);
    expect(isAnswerCancelledError(new Error(ANSWER_CANCELLED_MESSAGE))).toBe(false);
    expect(answerCancelledError(CALL)).toBeInstanceOf(OrcaBackendError);
  });
});
