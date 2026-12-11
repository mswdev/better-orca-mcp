import { describe, expect, it } from "vitest";
import { WorkerMessageReader } from "./worker-messages.js";

const reader = new WorkerMessageReader({ argumentLength: 10, resultLength: 10, lineLength: 10 });

describe("WorkerMessageReader", () => {
  it.each([
    { kind: "call", sequence: 1, function: "run", arguments: "[]" },
    { kind: "call", sequence: 2, function: "targets", problem: "too_large" },
    { kind: "output", text: "hello", truncated: false },
    { kind: "finished", outcome: { status: "returned" } },
    { kind: "finished", outcome: { status: "returned", result: "1" } },
    { kind: "finished", outcome: { status: "unreadable_result", problem: "not_data" } },
    { kind: "finished", outcome: { status: "threw", error: "Error: x", limit: "memory" } },
    { kind: "finished", outcome: { status: "syntax_error", error: "SyntaxError: x" } },
    { kind: "finished", outcome: { status: "unsettled" } },
    { kind: "finished", outcome: { status: "crashed", cause: "engine" } },
  ])("accepts %j", (message) => {
    expect(reader.read(message)).toEqual(message);
  });

  it.each([
    ["not an object", "call"],
    ["an unknown kind", { kind: "exec", command: "ls" }],
    ["an extra key", { kind: "output", text: "x", truncated: false, path: "/path/to/data" }],
    [
      "a function that is not a host function",
      { kind: "call", sequence: 1, function: "require", arguments: "[]" },
    ],
    [
      "a sequence that is not a positive whole number",
      { kind: "call", sequence: 1.5, function: "run", arguments: "[]" },
    ],
    [
      "arguments longer than the bound",
      { kind: "call", sequence: 1, function: "run", arguments: "[".repeat(11) },
    ],
    [
      "a call with both arguments and a problem",
      { kind: "call", sequence: 1, function: "run", arguments: "[]", problem: "not_data" },
    ],
    ["a call with neither", { kind: "call", sequence: 1, function: "run" }],
    ["a line longer than the bound", { kind: "output", text: "x".repeat(11), truncated: false }],
    [
      "a result longer than the bound",
      { kind: "finished", outcome: { status: "returned", result: "1".repeat(11) } },
    ],
    ["an unknown outcome", { kind: "finished", outcome: { status: "escaped" } }],
    [
      "an error description longer than the bound",
      { kind: "finished", outcome: { status: "threw", error: "x".repeat(1_001) } },
    ],
  ])("refuses %s", (_case, message) => {
    expect(reader.read(message)).toBeUndefined();
  });
});
