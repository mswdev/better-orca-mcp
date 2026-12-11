import { describe, expect, it } from "vitest";
import { isOrcaSessionId, isTerminalHandle } from "./orca-identifiers.js";

describe("isOrcaSessionId", () => {
  it.each([
    "00000000-0000-4000-8000-0000000000a1",
    "claude_00000000_0000_4000_8000_0000000000a1",
    "A1234567",
  ])("accepts %s", (value) => {
    expect(isOrcaSessionId(value)).toBe(true);
  });

  it.each([
    ["too short", "abc1234"],
    ["too long", `a${"b".repeat(128)}`],
    ["a flag", "--environment=x"],
    ["a leading dash", "-0000aaaa-0000"],
    ["a leading underscore", "_0000aaaa_0000"],
    ["a selector prefix", "orca_session_id:0000aaaa-0000"],
    ["a terminal handle", "term_0000aaaa-0000"],
    ["a structured worker handle", "structworker_0000aaaa"],
    ["whitespace", "0000aaaa 0000"],
    ["a trailing newline", "0000aaaa-0000\n"],
    ["a dot", "0000aaaa.0000"],
  ])("refuses %s", (_label, value) => {
    expect(isOrcaSessionId(value)).toBe(false);
  });
});

describe("isTerminalHandle", () => {
  it("accepts a terminal handle", () => {
    expect(isTerminalHandle("term_00000000-0000-4000-8000-0000000000a1")).toBe(true);
  });

  it.each([
    ["a bare prefix", "term_"],
    ["a structured worker handle", "structworker_abc"],
    ["a session id", "0000aaaa-0000-4000"],
    ["whitespace", "term_abc def"],
    ["a selector", "term_abc:1"],
  ])("refuses %s", (_label, value) => {
    expect(isTerminalHandle(value)).toBe(false);
  });
});
