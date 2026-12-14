import { describe, expect, it } from "vitest";
import { FAILURE_WORDS, failed, refusal, safeOrcaCode } from "./failure-words.js";

describe("safeOrcaCode", () => {
  it.each(["worktree_not_found", "timeout", "e2"])("keeps the plain code %s", (code) => {
    expect(safeOrcaCode(code)).toBe(code);
  });

  it.each([
    undefined,
    "",
    "Not_Found",
    "host.example.com",
    "/path/to/data",
    "not found",
    "x".repeat(49),
  ])("drops %s, which is not a plain lower-case code", (code) => {
    expect(safeOrcaCode(code)).toBeUndefined();
  });
});

describe("failed", () => {
  it("words a failure with the fixed sentence for its code", () => {
    const answer = failed("timeout", undefined, { target: "alpha" });

    expect(answer).toEqual({
      status: "failed",
      code: "timeout",
      message: FAILURE_WORDS.timeout,
      note: { target: "alpha" },
    });
  });

  it("adds Orca's code to the words and the note when it is a plain code", () => {
    const answer = failed("orca_error", "worktree_not_found", { target: "alpha" });

    expect(answer).toEqual({
      status: "failed",
      code: "orca_error",
      message: `${FAILURE_WORDS.orca_error} Orca's code: worktree_not_found.`,
      note: { target: "alpha", orcaCode: "worktree_not_found" },
    });
  });

  it("leaves out an Orca code that could carry a host name", () => {
    const answer = failed("orca_error", "orca.example.com", {});

    expect(answer).toEqual({
      status: "failed",
      code: "orca_error",
      message: FAILURE_WORDS.orca_error,
      note: {},
    });
  });
});

describe("refusal", () => {
  it("refuses with the code and words given, and a note when there is one", () => {
    expect(refusal("unknown_target", "Unknown.")).toEqual({
      status: "refused",
      code: "unknown_target",
      message: "Unknown.",
    });
    expect(refusal("policy_denied", "No.", { reason: "tier" })).toEqual({
      status: "refused",
      code: "policy_denied",
      message: "No.",
      note: { reason: "tier" },
    });
  });
});
