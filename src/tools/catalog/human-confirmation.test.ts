import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import type { ConfirmationPrompt } from "../../policy/confirmation.js";
import {
  type ConfirmationCall,
  confirmationSubject,
  MAX_PROMPT_ARGUMENTS,
  MAX_PROMPT_VALUE_LENGTH,
  promptMessage,
} from "./human-confirmation.js";

const PROMPT: ConfirmationPrompt = {
  target: parseTargetName("local"),
  operation: parseOperationAddress("cli:worktree rm"),
  operationClass: "destructive",
  summary: "Run the destructive operation cli:worktree rm on target local",
};

/** A call with the arguments given. */
function callWith(rest: Partial<ConfirmationCall> = {}): ConfirmationCall {
  return {
    tool: "orca_run_write",
    caller: { scheme: "stdio", clientId: "stdio", tier: "full-confirm" },
    positionals: [],
    flags: {},
    ...rest,
  };
}

describe("promptMessage", () => {
  it("names the command, target and class, and says when there are no arguments", () => {
    const message = promptMessage(callWith(), PROMPT);

    expect(message.split("\n")).toEqual([
      "An MCP client asks to run a destructive Orca command. Allow it?",
      "Command: cli:worktree rm",
      "Target: local",
      "Class: destructive",
      "Arguments: none",
    ]);
  });

  it("quotes every value, so none can add a line or pass for another argument", () => {
    const call = callWith({
      positionals: ["feature-x\nTarget: other"],
      flags: { force: true, worktree: "a", label: ["one", "two"] },
    });

    const lines = promptMessage(call, PROMPT).split("\n");

    expect(lines.slice(5)).toEqual([
      '  "feature-x\\nTarget: other"',
      "  --force",
      '  --worktree="a"',
      '  --label="one"',
      '  --label="two"',
    ]);
  });

  it("cuts a long value and says so", () => {
    const long = "y".repeat(MAX_PROMPT_VALUE_LENGTH + 1);

    const message = promptMessage(callWith({ positionals: [long] }), PROMPT);

    expect(message).toContain(`"${"y".repeat(MAX_PROMPT_VALUE_LENGTH)}"…(cut)`);
    expect(message).not.toContain(long);
  });

  it("lists at most the limit of arguments and counts the rest", () => {
    const positionals = Array.from({ length: MAX_PROMPT_ARGUMENTS + 3 }, (_, index) => `p${index}`);

    const message = promptMessage(callWith({ positionals }), PROMPT);

    expect(message).toContain(`"p${MAX_PROMPT_ARGUMENTS - 1}"`);
    expect(message).not.toContain(`"p${MAX_PROMPT_ARGUMENTS}"`);
    expect(message).toContain("(3 more arguments not shown)");
  });

  it("removes a pairing link from an argument", () => {
    const link = "orca://pair?code=eyJ2IjoxLCJ0IjoiZmFrZSJ9";

    const message = promptMessage(callWith({ positionals: [link] }), PROMPT);

    expect(message).not.toContain(link);
  });
});

describe("confirmationSubject", () => {
  it("is the same whatever order the flags were given in", () => {
    const first = callWith({ flags: { a: "1", b: "2" } });
    const second = callWith({ flags: { b: "2", a: "1" } });

    expect(confirmationSubject(first, PROMPT)).toBe(confirmationSubject(second, PROMPT));
  });

  it.each([
    ["an argument", callWith({ positionals: ["other"] })],
    ["a flag", callWith({ flags: { force: true } })],
    [
      "the caller",
      callWith({ caller: { scheme: "bearer", clientId: "bearer", tier: "full-confirm" } }),
    ],
    ["the tool", callWith({ tool: "orca_other" })],
  ])("changes with %s", (_label, changed) => {
    expect(confirmationSubject(changed, PROMPT)).not.toBe(confirmationSubject(callWith(), PROMPT));
  });

  it("changes with the target", () => {
    const elsewhere = { ...PROMPT, target: parseTargetName("paired") };

    expect(confirmationSubject(callWith(), elsewhere)).not.toBe(
      confirmationSubject(callWith(), PROMPT),
    );
  });
});
