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

    expect(message?.split("\n")).toEqual([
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
      flags: { worktree: "a", label: ["one", "two"], force: true },
    });

    const lines = promptMessage(call, PROMPT)?.split("\n");

    expect(lines?.slice(5)).toEqual([
      '  "feature-x\\nTarget: other"',
      "  --force",
      '  --label="one"',
      '  --label="two"',
      '  --worktree="a"',
    ]);
  });

  it.each([
    ["a right-to-left override", "\u202e", "\\u202e"],
    ["a zero-width space", "\u200b", "\\u200b"],
    ["a C1 control", "\u0085", "\\u0085"],
    ["a line separator", "\u2028", "\\u2028"],
    ["a combining grapheme joiner", "\u034f", "\\u034f"],
    ["a variation selector", "\ufe0f", "\\ufe0f"],
    ["a Hangul filler", "\u3164", "\\u3164"],
    ["a no-break space", "\u00a0", "\\u00a0"],
    ["a private-use character", "\ue000", "\\ue000"],
    ["a tag character", "\u{e0041}", "\\u{e0041}"],
  ])("escapes %s", (_label, character, escaped) => {
    const message = promptMessage(callWith({ positionals: [`a${character}b`] }), PROMPT);

    expect(message).toContain(`"a${escaped}b"`);
    expect(message).not.toContain(character);
  });

  it("leaves plain spaces and visible text as they are", () => {
    const message = promptMessage(callWith({ positionals: ["fix the café sign"] }), PROMPT);

    expect(message).toContain('"fix the café sign"');
  });

  it("shows a value at the length limit in full", () => {
    const longest = "y".repeat(MAX_PROMPT_VALUE_LENGTH);

    expect(promptMessage(callWith({ flags: { name: [longest] } }), PROMPT)).toContain(longest);
  });

  it.each([
    ["a positional", callWith({ positionals: ["y".repeat(MAX_PROMPT_VALUE_LENGTH + 1)] })],
    ["a flag value", callWith({ flags: { name: "y".repeat(MAX_PROMPT_VALUE_LENGTH + 1) } })],
    [
      "a repeated flag's value",
      callWith({ flags: { name: ["a", "y".repeat(MAX_PROMPT_VALUE_LENGTH + 1)] } }),
    ],
  ])("refuses to ask about a call with %s longer than it shows", (_label, call) => {
    expect(promptMessage(call, PROMPT)).toBeUndefined();
  });

  it("shows the limit of arguments, and refuses to ask about a call with more", () => {
    const words = (count: number) => Array.from({ length: count }, (_, index) => `p${index}`);

    const atLimit = promptMessage(callWith({ positionals: words(MAX_PROMPT_ARGUMENTS) }), PROMPT);
    const over = promptMessage(callWith({ positionals: words(MAX_PROMPT_ARGUMENTS + 1) }), PROMPT);

    expect(atLimit).toContain(`"p${MAX_PROMPT_ARGUMENTS - 1}"`);
    expect(over).toBeUndefined();
  });

  it("counts each value of a repeated flag as an argument", () => {
    const values = Array.from({ length: MAX_PROMPT_ARGUMENTS + 1 }, (_, index) => `v${index}`);

    expect(promptMessage(callWith({ flags: { label: values } }), PROMPT)).toBeUndefined();
  });

  it("removes a pairing link from an argument and says a value was hidden", () => {
    const link = "orca://pair?code=eyJ2IjoxLCJ0IjoiZmFrZSJ9";

    const message = promptMessage(callWith({ positionals: [link] }), PROMPT);

    expect(message).not.toContain(link);
    expect(message?.split("\n").at(-1)).toBe(
      "Some values that look like secrets are hidden above.",
    );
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
