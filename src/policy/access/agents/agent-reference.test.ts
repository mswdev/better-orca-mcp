import { describe, expect, it } from "vitest";
import {
  formatAgentReference,
  MAX_AGENT_REFERENCE_LENGTH,
  parseAgentReference,
} from "./agent-reference.js";

const SESSION_ID = "00000000-0000-4000-8000-0000000000a1";
const HANDLE = "term_00000000-0000-4000-8000-0000000000b2";

describe("formatAgentReference and parseAgentReference", () => {
  it("round-trips a reference by session", () => {
    const reference = formatAgentReference({ form: "session", orcaSessionId: SESSION_ID });

    expect(reference).toBe(`s.${SESSION_ID}`);
    expect(parseAgentReference(reference)).toEqual({ form: "session", orcaSessionId: SESSION_ID });
  });

  it("round-trips a reference by terminal handle", () => {
    const reference = formatAgentReference({ form: "terminal", terminalHandle: HANDLE });

    expect(reference).toBe(`t.${HANDLE}`);
    expect(parseAgentReference(reference)).toEqual({ form: "terminal", terminalHandle: HANDLE });
  });

  it("fits the longest ids of both forms within the maximum length", () => {
    const longestSession = `s.a${"b".repeat(127)}`;
    const longestHandle = `t.term_${"c".repeat(128)}`;

    expect(parseAgentReference(longestSession)).toBeDefined();
    expect(parseAgentReference(longestHandle)).toBeDefined();
    expect(longestHandle.length).toBeLessThanOrEqual(MAX_AGENT_REFERENCE_LENGTH);
  });

  it.each([
    ["an empty string", ""],
    ["a bare session id", SESSION_ID],
    ["a bare terminal handle", HANDLE],
    ["Orca's own address", `orca_session_id:${SESSION_ID}`],
    ["a flag", "--environment=other"],
    ["a flag after the prefix", "s.--environment=other"],
    ["a selector after the prefix", `s.orca_session_id:${SESSION_ID}`],
    ["a terminal handle in the session form", `s.${HANDLE}`],
    ["a session id in the terminal form", `t.${SESSION_ID}`],
    ["a structured worker handle", "t.structworker_0000bbbb"],
    ["a leading space", ` s.${SESSION_ID}`],
    ["a trailing newline", `s.${SESSION_ID}\n`],
    ["an inner space", "s.0000aaaa 0000-4000"],
    ["an unknown form", `x.${SESSION_ID}`],
    ["an upper-case prefix", `S.${SESSION_ID}`],
    ["a path selector", "s.path:/home"],
    ["an over-long value", `s.${"a".repeat(MAX_AGENT_REFERENCE_LENGTH)}`],
  ])("refuses %s", (_label, value) => {
    expect(parseAgentReference(value)).toBeUndefined();
  });
});
