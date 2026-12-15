import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import {
  GATED_FAILURE_WORDS,
  type GatedFailureCode,
  type GatedRefusal,
} from "../../policy/access/gated-call.js";
import {
  CHECK_NOT_FINISHED_SENTENCE,
  isActionOutcomeUnknown,
  mayHaveCompletedEarlierSteps,
  OUTCOME_UNKNOWN_SENTENCE,
  toolErrorFromActionRefusal,
  toolErrorFromCheckRefusal,
  withActionEffect,
} from "./action-errors.js";
import { ToolError } from "./tool-error.js";

const OPERATION = parseOperationAddress("cli:terminal send");
const ALPHA = parseTargetName("alpha");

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
  ])("is false after %s", (_name, refusal) => {
    expect(isActionOutcomeUnknown(refusal.failure)).toBe(false);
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
});
