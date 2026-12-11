import { describe, expect, it } from "vitest";
import { envelopeFixture, recordEnvelope } from "./envelope-recorder.js";
import type { HarnessAnswer } from "./harness-client.js";

const FAKE_HANDLE = "term_6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("envelopeFixture", () => {
  it("numbers arguments and envelope together and keeps the exit code", () => {
    const answer: HarnessAnswer = {
      args: ["terminal", "read", `--terminal=${FAKE_HANDLE}`],
      exitCode: 0,
      envelope: { ok: true, result: { terminal: { handle: FAKE_HANDLE } } },
      stderr: "",
    };

    const fixture = envelopeFixture(answer);

    expect(fixture).toEqual({
      command: "orca terminal read",
      args: ["terminal", "read", "--terminal=term_<uuid-1>"],
      exitCode: 0,
      envelope: { ok: true, result: { terminal: { handle: "term_<uuid-1>" } } },
    });
  });
});

describe("envelopeFixture, positional values", () => {
  it("scrubs ids that the command path keeps", () => {
    const answer: HarnessAnswer = {
      args: ["agent", "read", "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b"],
      exitCode: 0,
      envelope: { ok: true },
      stderr: "",
    };

    expect(envelopeFixture(answer).command).toBe("orca agent read <uuid-1>");
  });
});

describe("envelopeFixture, chosen values", () => {
  it("replaces literal values the test chose with fixed placeholders", () => {
    const answer: HarnessAnswer = {
      args: ["search", "quokka1234abcd"],
      exitCode: 0,
      envelope: { ok: true, result: { snippet: "[[quokka1234abcd]] prompt" } },
      stderr: "",
    };

    const fixture = envelopeFixture(answer, { quokka1234abcd: "<search-token>" });

    expect(fixture.command).toBe("orca search <search-token>");
    expect(fixture.envelope).toEqual({
      ok: true,
      result: { snippet: "[[<search-token>]] prompt" },
    });
  });
});

describe("recordEnvelope", () => {
  it("refuses a fixture name that is not kebab-case", () => {
    const answer: HarnessAnswer = {
      args: [],
      exitCode: 0,
      envelope: { ok: true },
      stderr: "",
    };

    expect(() => recordEnvelope("../escape", answer)).toThrow(/kebab-case/);
  });
});
