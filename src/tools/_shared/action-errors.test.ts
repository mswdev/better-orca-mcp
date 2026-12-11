import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import type { GatedFailureCode, GatedRefusal } from "../../policy/access/gated-call.js";
import {
  isActionOutcomeUnknown,
  OUTCOME_UNKNOWN_SENTENCE,
  toolErrorFromActionRefusal,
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
