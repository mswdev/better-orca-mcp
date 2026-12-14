import type { ServerContext } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import type { ConfirmationPrompt } from "../../policy/confirmation.js";
import { ConfirmationTickets } from "./confirmation-tickets.js";
import {
  type ConfirmationCall,
  canonicalJson,
  confirmationSubject,
  confirmThroughClient,
  MAX_PROMPT_ARGUMENTS,
  MAX_PROMPT_PARAMETERS_DEPTH,
  MAX_PROMPT_PARAMETERS_LENGTH,
  MAX_PROMPT_VALUE_LENGTH,
  promptMessage,
} from "./human-confirmation.js";

const PROMPT: ConfirmationPrompt = {
  target: parseTargetName("local"),
  operation: parseOperationAddress("cli:worktree rm"),
  operationClass: "destructive",
  summary: "Run the destructive operation cli:worktree rm on target local",
};

const RPC_PROMPT: ConfirmationPrompt = {
  target: parseTargetName("local"),
  operation: parseOperationAddress("rpc:worktree.rm"),
  operationClass: "destructive",
  summary: "Run the destructive operation rpc:worktree.rm on target local",
};
/** The ticket codec reads no context. */
const CONTEXT = {} as ServerContext;
/** A person's accepted confirmation form. */
const ACCEPTED = { confirm: { action: "accept", content: { confirm: true } } };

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

describe("canonicalJson", () => {
  it("sorts keys at every depth and keeps lists in order", () => {
    const value = { b: [{ d: 1, c: null }, "x"], a: { z: true, y: "é\n" } };

    expect(canonicalJson(value)).toBe('{"a":{"y":"é\\n","z":true},"b":[{"c":null,"d":1},"x"]}');
  });

  it("keeps a __proto__ key as a key, and leaves out undefined as JSON does", () => {
    const value = JSON.parse('{"__proto__": {"x": 1}}') as Record<string, unknown>;

    expect(canonicalJson({ ...value, gone: undefined })).toBe('{"__proto__":{"x":1}}');
    expect(canonicalJson([undefined])).toBe("[null]");
    expect(canonicalJson(undefined)).toBe("null");
  });
});

describe("the prompt for a runtime method", () => {
  it("shows the parameters as canonical JSON, escaped like arguments", () => {
    const call = callWith({ params: { worktree: "id:w\u202e", force: true } });

    const lines = promptMessage(call, RPC_PROMPT)?.split("\n");

    expect(lines).toEqual([
      "An MCP client asks to run a destructive Orca runtime method. Allow it?",
      "Command: rpc:worktree.rm",
      "Target: local",
      "Class: destructive",
      'Parameters: {"force":true,"worktree":"id:w\\u202e"}',
    ]);
  });

  it("hides a secret parameter's value and says so", () => {
    const prompt = {
      ...RPC_PROMPT,
      operation: parseOperationAddress("rpc:browser.setCredentials"),
    };
    const call = callWith({ params: { user: "u", pass: "fake-sentinel-pass" } });

    const message = promptMessage(call, prompt);

    expect(message).not.toContain("fake-sentinel-pass");
    expect(message?.split("\n").at(-1)).toBe(
      "Some values that look like secrets are hidden above.",
    );
  });

  it("shows parameters at the length and depth bounds, and refuses to ask past them", () => {
    const longest = { a: "x".repeat(MAX_PROMPT_PARAMETERS_LENGTH - '{"a":""}'.length) };
    const deepest = nested(MAX_PROMPT_PARAMETERS_DEPTH);

    expect(promptMessage(callWith({ params: longest }), RPC_PROMPT)).toBeDefined();
    expect(promptMessage(callWith({ params: { a: `${longest.a}x` } }), RPC_PROMPT)).toBeUndefined();
    expect(promptMessage(callWith({ params: deepest }), RPC_PROMPT)).toBeDefined();
    expect(
      promptMessage(callWith({ params: nested(MAX_PROMPT_PARAMETERS_DEPTH + 1) }), RPC_PROMPT),
    ).toBeUndefined();
  });
});

describe("a confirmation of a runtime method's call", () => {
  it("is the same whatever order the keys were given in, at any depth", () => {
    const first = callWith({ params: { a: { c: 1, d: 2 }, b: 1 } });
    const second = callWith({ params: { b: 1, a: { d: 2, c: 1 } } });

    expect(confirmationSubject(first, RPC_PROMPT)).toBe(confirmationSubject(second, RPC_PROMPT));
  });

  it("answers a fresh prompt, never the approval, when a nested value changed", async () => {
    const tickets = new ConfirmationTickets();
    const approved = callWith({ params: { worktree: "w", options: { force: false } } });
    const changed = callWith({ params: { worktree: "w", options: { force: true } } });
    const asked = confirmThroughClient(approved, inputOf(), tickets);
    await asked.confirm(RPC_PROMPT);
    const requestState = asked.pendingRequest()?.result.requestState;

    const same = await confirmThroughClient(approved, inputOf(requestState), tickets).confirm(
      RPC_PROMPT,
    );
    const retried = confirmThroughClient(changed, inputOf(requestState), tickets);
    const answer = await retried.confirm(RPC_PROMPT);

    expect(requestState).toEqual(expect.any(String));
    expect(same).toBe("confirmed");
    expect(answer).toBe("pending");
    expect(retried.pendingRequest()).toBeDefined();
  });
});

/** What a prompting client sent: an accepted answer under a ticket, or nothing yet. */
function inputOf(requestState?: string) {
  return {
    canElicit: true,
    responses: requestState === undefined ? undefined : ACCEPTED,
    requestState,
    context: CONTEXT,
  };
}

/** Parameters whose deepest value, a string, lies `depth` levels inside them. */
function nested(depth: number): Record<string, unknown> {
  let value: unknown = "x";
  for (let level = 0; level < depth; level += 1) {
    value = { a: value };
  }
  return value as Record<string, unknown>;
}
