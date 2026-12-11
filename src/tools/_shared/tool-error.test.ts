import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import {
  AgentNotFoundError,
  InvalidAgentReferenceError,
} from "../../policy/access/agents/agent-resolution.js";
import {
  describeExpectedFailure,
  MAX_ERROR_MESSAGE_LENGTH,
  ToolError,
  toErrorMessage,
  toolErrorFromRefusal,
  toolErrorResult,
} from "./tool-error.js";
import { TRUNCATION_MARKER } from "./untrusted-text.js";

const ALPHA = parseTargetName("alpha");
const PS = parseOperationAddress("cli:worktree ps");

describe("toolErrorFromRefusal", () => {
  it("reports a target outside the allow-list as an unknown target, without its name", () => {
    const error = toolErrorFromRefusal({
      status: "denied",
      target: parseTargetName("hidden-prod"),
      operation: PS,
      reason: "target_not_allowed",
      message: "Target hidden-prod is not allowed.",
    });

    expect(error.details).toEqual({
      code: "unknown_target",
      message: "Unknown target. Call orca_targets for the targets available to this client.",
    });
    expect(JSON.stringify(error.details)).not.toContain("hidden-prod");
  });

  it("reports any other denial as policy_denied with its reason and target", () => {
    const error = toolErrorFromRefusal({
      status: "denied",
      target: ALPHA,
      operation: PS,
      reason: "tier",
      message: "Needs full.",
    });

    expect(error.details).toEqual({
      code: "policy_denied",
      message: "Needs full.",
      target: "alpha",
      operation: "cli:worktree ps",
      reason: "tier",
    });
  });

  it("reports a failure with its operation and Orca's code", () => {
    const error = toolErrorFromRefusal({
      status: "failed",
      target: ALPHA,
      failure: {
        code: "orca_error",
        message: "No.",
        operation: PS,
        orcaCode: "not_found",
        retryable: false,
      },
    });

    expect(error.details).toEqual({
      code: "orca_error",
      message: "No.",
      target: "alpha",
      operation: "cli:worktree ps",
      orcaCode: "not_found",
      retryable: false,
    });
  });

  it("leaves out an operation and Orca code the failure does not have", () => {
    const error = toolErrorFromRefusal({
      status: "failed",
      target: ALPHA,
      failure: { code: "timeout", message: "Slow.", retryable: true },
    });

    expect(error.details).toEqual({
      code: "timeout",
      message: "Slow.",
      target: "alpha",
      retryable: true,
    });
  });
});

describe("describeExpectedFailure", () => {
  it("describes a malformed agent reference as invalid arguments", () => {
    expect(describeExpectedFailure(new InvalidAgentReferenceError())).toEqual({
      code: "invalid_arguments",
      message: new InvalidAgentReferenceError().message,
      retryable: false,
    });
  });

  it("describes an agent that is not found, naming only the target", () => {
    const error = new AgentNotFoundError(ALPHA);

    expect(describeExpectedFailure(error)).toEqual({
      code: "agent_not_found",
      message: error.message,
      target: "alpha",
      retryable: false,
    });
  });

  it("does not describe an unexpected error", () => {
    expect(describeExpectedFailure(new Error("boom"))).toBeUndefined();
    expect(describeExpectedFailure("boom")).toBeUndefined();
  });
});

describe("toolErrorResult", () => {
  it("is an error result with the error as compact JSON text and no structured content", () => {
    const result = toolErrorResult({ code: "unknown_target", message: "Unknown target." });

    expect(result).toEqual({
      isError: true,
      content: [
        { type: "text", text: '{"error":{"code":"unknown_target","message":"Unknown target."}}' },
      ],
    });
  });
});

describe("toErrorMessage", () => {
  it("cuts a long message to the limit and replaces control characters", () => {
    const message = toErrorMessage(`bad\u001b[2J ${"x".repeat(MAX_ERROR_MESSAGE_LENGTH)}`);

    expect(message).toHaveLength(MAX_ERROR_MESSAGE_LENGTH);
    expect(message.startsWith("bad\ufffd[2J ")).toBe(true);
    expect(message.endsWith(TRUNCATION_MARKER)).toBe(true);
  });

  it("redacts a bearer token at the strict level", () => {
    expect(toErrorMessage("Authorization: Bearer abc.def.ghi")).not.toContain("abc.def.ghi");
  });

  it("bounds the message of every ToolError and every error result", () => {
    const long = "y".repeat(MAX_ERROR_MESSAGE_LENGTH * 2);

    const error = new ToolError({ code: "internal", message: long });
    const result = toolErrorResult({ code: "internal", message: long });

    expect(error.details.message).toHaveLength(MAX_ERROR_MESSAGE_LENGTH);
    expect(error.message).toHaveLength(MAX_ERROR_MESSAGE_LENGTH);
    const [block] = result.content as { text: string }[];
    expect(JSON.parse(block?.text ?? "").error.message).toHaveLength(MAX_ERROR_MESSAGE_LENGTH);
  });
});
