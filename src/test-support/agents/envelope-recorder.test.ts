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
