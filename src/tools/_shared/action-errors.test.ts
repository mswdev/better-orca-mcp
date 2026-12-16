import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import {
  GATED_FAILURE_WORDS,
  type GatedFailureCode,
  type GatedRefusal,
} from "../../policy/access/gated-call.js";
import {
  ACTING_CHECK_NOT_FINISHED_SENTENCE,
  CHECK_NOT_FINISHED_SENTENCE,
  EARLIER_STEPS_SENTENCE,
  failedCallSentence,
  isActionOutcomeUnknown,
  isRefusedByThisServer,
  mayHaveCompletedEarlierSteps,
  mayHaveTakenEffect,
  OUTCOME_UNKNOWN_SENTENCE,
  toolErrorFromActingCheckRefusal,
  toolErrorFromActionRefusal,
  toolErrorFromCheckRefusal,
  withActionEffect,
} from "./action-errors.js";
import { ToolError } from "./tool-error.js";

const OPERATION = parseOperationAddress("cli:terminal send");
const ALPHA = parseTargetName("alpha");

/** A failed outcome this server never started: no slot came in time, or its caller cancelled it. */
function neverStarted(code: "timeout" | "cancelled"): Extract<GatedRefusal, { status: "failed" }> {
  const outcome = failure(code);
  return { ...outcome, failure: { ...outcome.failure, serverNeverStarted: true } };
}

/** A failed outcome with a code and, when given, Orca's own code. */
function failure(
  code: GatedFailureCode,
  orcaCode?: string,
): Extract<GatedRefusal, { status: "failed" }> {
  return {
    status: "failed",
    target: ALPHA,
    failure: {
      code,
      message: "It failed.",
      operation: OPERATION,
      retryable: true,
      ...(orcaCode === undefined ? {} : { orcaCode }),
    },
  };
}

describe("isActionOutcomeUnknown", () => {
  it.each(["timeout", "cancelled", "target_unreachable", "unexpected_answer", "internal"] as const)(
    "is true after %s",
    (code) => {
      expect(isActionOutcomeUnknown(failure(code).failure)).toBe(true);
    },
  );

  it.each([
    "runtime_timeout",
    "runtime_unavailable",
    "operation_unknown",
    "agent_session_operation_unknown",
  ])("is true after Orca's %s", (orcaCode) => {
    expect(isActionOutcomeUnknown(failure("orca_error", orcaCode).failure)).toBe(true);
  });

  it.each([
    ["Orca's refusal", failure("orca_error", "agent_prompt_blocked")],
    ["Orca's error with no code", failure("orca_error")],
    ["refused arguments", failure("invalid_arguments")],
    ["a timeout this server never started", neverStarted("timeout")],
    ["a cancellation this server never started", neverStarted("cancelled")],
  ])("is false after %s", (_name, refusal) => {
    expect(isActionOutcomeUnknown(refusal.failure)).toBe(false);
  });
});

describe("mayHaveTakenEffect and failedCallSentence: one rule for the run tools and scripts", () => {
  it.each([
    ["a write that timed out", failure("timeout"), "write", true],
    [
      "an unclassified operation that lost its connection",
      failure("target_unreachable"),
      undefined,
      true,
    ],
    ["a read that timed out", failure("timeout"), "read", false],
    ["a write this server never started", neverStarted("timeout"), "write", false],
    ["a write Orca refused", failure("orca_error", "agent_prompt_blocked"), "write", false],
  ] as const)("%s: may have taken effect is %s", (_name, outcome, operationClass, expected) => {
    expect(mayHaveTakenEffect(outcome.failure, operationClass)).toBe(expected);
  });

  it("gives the unknown-outcome sentence first, the earlier-steps one after Orca's refusal, and none to a read", () => {
    const refusedWrite = failure("orca_error", "agent_prompt_blocked").failure;

    expect(failedCallSentence(failure("timeout").failure, "write")).toBe(OUTCOME_UNKNOWN_SENTENCE);
    expect(failedCallSentence(failure("orca_error", "runtime_timeout").failure, "write")).toBe(
      OUTCOME_UNKNOWN_SENTENCE,
    );
    expect(failedCallSentence(refusedWrite, "write")).toBe(EARLIER_STEPS_SENTENCE);
    expect(failedCallSentence(failure("timeout").failure, "read")).toBeUndefined();
    expect(failedCallSentence(neverStarted("timeout").failure, "write")).toBeUndefined();
  });
});

describe("toolErrorFromActionRefusal", () => {
  it("says a denial did nothing", () => {
    const error = toolErrorFromActionRefusal({
      status: "denied",
      target: ALPHA,
      operation: OPERATION,
      reason: "tier",
      message: "Not at this tier.",
    });

    expect(error.details).toMatchObject({ code: "policy_denied", reason: "tier", effect: "none" });
  });

  it("says Orca's refusal did nothing, keeping Orca's code", () => {
    const error = toolErrorFromActionRefusal(failure("orca_error", "agent_prompt_blocked"));

    expect(error.details).toMatchObject({
      code: "orca_error",
      orcaCode: "agent_prompt_blocked",
      effect: "none",
      message: "It failed.",
    });
  });

  it("says an action this server never started did nothing, keeping its own words and retryable", () => {
    const error = toolErrorFromActionRefusal(neverStarted("timeout"));

    expect(error.details).toMatchObject({
      code: "timeout",
      effect: "none",
      retryable: true,
      message: "It failed.",
    });
  });

  it("says a timed-out action may have happened, and is not retryable", () => {
    const error = toolErrorFromActionRefusal(failure("timeout"));

    expect(error.details).toMatchObject({
      code: "timeout",
      effect: "unknown",
      retryable: false,
      message: `It failed. ${OUTCOME_UNKNOWN_SENTENCE}`,
    });
  });
});

describe("withActionEffect", () => {
  it("sets the effect, adds the sentence and makes the error not retryable", () => {
    const error = new ToolError({ code: "timeout", message: "Slow.", retryable: true });

    const changed = withActionEffect(error, "partial", "The text was typed.");

    expect(changed.details).toEqual({
      code: "timeout",
      message: "Slow. The text was typed.",
      retryable: false,
      effect: "partial",
    });
  });
});

describe("mayHaveCompletedEarlierSteps", () => {
  const noClaimCodes = [
    "orca_error",
    "invalid_arguments",
    "not_supported",
    "target_unauthenticated",
    "incompatible_protocol",
  ] as const;

  it.each(noClaimCodes)("is true when the target's Orca gave %s for a write", (code) => {
    expect(mayHaveCompletedEarlierSteps(failure(code, "some_code").failure, "write")).toBe(true);
    expect(mayHaveCompletedEarlierSteps({ code, untrustedMessage: "Refused." }, "exec")).toBe(true);
  });

  it("counts an unclassified operation as one that may change something", () => {
    expect(
      mayHaveCompletedEarlierSteps(failure("orca_error", "some_code").failure, undefined),
    ).toBe(true);
  });

  it("is false for a read", () => {
    expect(mayHaveCompletedEarlierSteps(failure("orca_error", "some_code").failure, "read")).toBe(
      false,
    );
  });

  it("is false when this server refused the call, so the target never answered", () => {
    expect(mayHaveCompletedEarlierSteps(failure("invalid_arguments").failure, "write")).toBe(false);
  });

  it.each([
    "timeout",
    "cancelled",
    "target_unreachable",
    "internal",
    "unexpected_answer",
    "target_selection_rejected",
    "backend_unavailable",
  ] as const)("is false for %s, whose words already say what ran", (code) => {
    expect(mayHaveCompletedEarlierSteps(failure(code, "some_code").failure, "write")).toBe(false);
  });
});

describe("toolErrorFromCheckRefusal", () => {
  it("calls a cut-off read unfinished, never something that may have taken effect", () => {
    const refusal = failure("timeout");

    const error = toolErrorFromCheckRefusal(refusal, "Nothing was started.");

    expect(error.details).toMatchObject({
      code: "timeout",
      message: `${CHECK_NOT_FINISHED_SENTENCE} Nothing was started.`,
      effect: "none",
    });
  });

  it("calls a read Orca could not finish unfinished too", () => {
    const error = toolErrorFromCheckRefusal(failure("orca_error", "runtime_timeout"), "Done.");

    expect(error.details.message).toBe(`${CHECK_NOT_FINISHED_SENTENCE} Done.`);
  });

  it("keeps the words of any other failure, and of a denial", () => {
    const refused = toolErrorFromCheckRefusal(failure("orca_error", "no_such_repo"), "Done.");
    const denial: GatedRefusal = {
      status: "denied",
      target: ALPHA,
      operation: OPERATION,
      reason: "tier",
      message: "Not at this tier.",
    };

    expect(refused.details.message).toBe("It failed. Done.");
    expect(toolErrorFromCheckRefusal(denial, "Done.").details).toMatchObject({
      message: "Not at this tier. Done.",
      effect: "none",
    });
  });
});

describe("isRefusedByThisServer", () => {
  it.each([
    "orca_error",
    "invalid_arguments",
    "not_supported",
    "target_unauthenticated",
    "incompatible_protocol",
  ] as const)("is true for %s with neither Orca's code nor its explanation", (code) => {
    expect(isRefusedByThisServer(failure(code).failure)).toBe(true);
  });

  it("is false once Orca's code or explanation is there", () => {
    expect(isRefusedByThisServer(failure("invalid_arguments", "invalid_argument").failure)).toBe(
      false,
    );
    expect(isRefusedByThisServer({ code: "orca_error", untrustedMessage: "No." })).toBe(false);
  });

  it.each(["timeout", "target_selection_rejected", "unexpected_answer"] as const)(
    "is false for %s, whose words are not Orca's refusal",
    (code) => {
      expect(isRefusedByThisServer(failure(code).failure)).toBe(false);
    },
  );
});

describe("toolErrorFromActingCheckRefusal", () => {
  const words = { mayHaveRun: "The check may have run a tool.", notDone: "Nothing launched." };
  const denial: GatedRefusal = {
    status: "denied",
    target: ALPHA,
    operation: OPERATION,
    reason: "denied_by_pattern",
    message: "Denied here.",
  };

  it.each([
    ["a denial", denial, "Denied here. Nothing launched."],
    ["this server's own refusal", failure("invalid_arguments"), "It failed. Nothing launched."],
    [
      "a call this server never started",
      failure("backend_unavailable"),
      "It failed. Nothing launched.",
    ],
    [
      "a refused target selection",
      failure("target_selection_rejected"),
      "It failed. Nothing launched.",
    ],
    [
      "a check this server never started for want of a slot",
      neverStarted("timeout"),
      "It failed. Nothing launched.",
    ],
  ])("says only what was not done after %s, with nothing done", (_name, refusal, message) => {
    const error = toolErrorFromActingCheckRefusal(refusal, words);

    expect(error.details).toMatchObject({ message, effect: "none" });
  });

  it("says Orca's refusal may have let the check run, and what was not done", () => {
    const error = toolErrorFromActingCheckRefusal(
      failure("orca_error", "model_catalog_unavailable"),
      words,
    );

    expect(error.details).toMatchObject({
      code: "orca_error",
      orcaCode: "model_catalog_unavailable",
      message: "It failed. The check may have run a tool. Nothing launched.",
      effect: "partial",
      retryable: true,
    });
  });

  it.each([
    ["timeout", undefined],
    ["target_unreachable", undefined],
    ["orca_error", "runtime_timeout"],
  ] as const)("calls a check cut off by %s %s unfinished", (code, orcaCode) => {
    const error = toolErrorFromActingCheckRefusal(failure(code, orcaCode), words);

    expect(error.details).toMatchObject({
      message: `${ACTING_CHECK_NOT_FINISHED_SENTENCE} The check may have run a tool. Nothing launched.`,
      effect: "partial",
    });
  });

  it("keeps the words of an answer this server could not read, which came back whole", () => {
    const error = toolErrorFromActingCheckRefusal(failure("unexpected_answer"), words);

    expect(error.details.message).toBe(
      "It failed. The check may have run a tool. Nothing launched.",
    );
  });
});

describe("an action error's words agree with its effect", () => {
  const codes = [...Object.keys(GATED_FAILURE_WORDS)] as GatedFailureCode[];
  const orcaCodes = [undefined, "agent_prompt_blocked", "runtime_timeout", "operation_unknown"];
  const refusals = codes.flatMap((code) =>
    orcaCodes.map((orcaCode) => {
      const refusal = failure(code, orcaCode);
      const words = GATED_FAILURE_WORDS[code];
      return { ...refusal, failure: { ...refusal.failure, message: words, untrustedMessage: "x" } };
    }),
  );
  const mayHaveTakenEffect = /may have taken effect/i;

  it.each(refusals)("for $failure.code with Orca's code $failure.orcaCode", (refusal) => {
    const action = toolErrorFromActionRefusal(refusal).details;
    const check = toolErrorFromCheckRefusal(refusal, "Nothing was started.").details;

    if (action.effect === "none") {
      expect(action.message).not.toMatch(mayHaveTakenEffect);
    } else {
      expect(action.effect).toBe("unknown");
      expect(action.message).toMatch(mayHaveTakenEffect);
    }
    expect(check.effect).toBe("none");
    expect(check.message).not.toMatch(mayHaveTakenEffect);
  });

  it.each(refusals)(
    "for a check that is not a read, $failure.code with Orca's code $failure.orcaCode",
    (refusal) => {
      const words = { mayHaveRun: "The check may have run a tool.", notDone: "Nothing launched." };

      const check = toolErrorFromActingCheckRefusal(refusal, words).details;

      expect(check.message).not.toMatch(mayHaveTakenEffect);
      expect(check.message).not.toMatch(/nothing was (created or )?started/i);
      expect(check.message).toContain(words.notDone);
      expect(check.message.includes(words.mayHaveRun)).toBe(check.effect === "partial");
      expect(check.effect).not.toBe("unknown");
    },
  );

  it.each(codes)("for a check that is not a read, this server's own %s", (code) => {
    const words = { mayHaveRun: "The check may have run a tool.", notDone: "Nothing launched." };
    const refusal = failure(code);
    const own = { ...refusal, failure: { ...refusal.failure, message: GATED_FAILURE_WORDS[code] } };

    const check = toolErrorFromActingCheckRefusal(own, words).details;

    expect(check.message).not.toMatch(mayHaveTakenEffect);
    expect(check.message.includes(words.mayHaveRun)).toBe(check.effect === "partial");
  });
});
