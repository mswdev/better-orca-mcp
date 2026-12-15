import { describe, expect, it } from "vitest";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import { failure, type SandboxRunResult } from "../../sandbox/engine/run-result.js";
import { MAX_OUTPUT_BYTES, MAX_RESULT_BYTES } from "../../sandbox/limits.js";
import { ONE_LINE_BREAKS } from "../../test-support/_shared/line-breaks.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  findKeptPiece,
  wrapWithShortLastPiece,
} from "../../test-support/redaction/fake-offers.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { buildExecuteOutput, fitExecuteOutput, runLimitsFor } from "./execute-output.js";
import type { ExecuteOutput } from "./execute-schema.js";

/** A fake pairing link, as a script might copy it out of a terminal. */
const PAIRING_LINK = "orca://pair?code=fake-pairing-code-123";
/** The smallest output limit the server accepts. */
const MIN_OUTPUT_LIMIT_BYTES = 1024;

function runCall(sequence: number, status: HostCallRecord["status"] = "succeeded"): HostCallRecord {
  return {
    sequence,
    function: "run",
    arguments: ["alpha", "cli:worktree list"],
    status,
    startedAfterMs: sequence,
    ...(status === "running" ? {} : { durationMs: 1 }),
    note: { target: "alpha", operation: "cli:worktree list", operationClass: "read" },
  };
}

function runResult(overrides: Partial<SandboxRunResult> = {}): SandboxRunResult {
  return {
    outcome: { status: "completed", result: { ok: true } },
    calls: [],
    output: { lines: [], truncated: false },
    durationMs: 12.4,
    ...overrides,
  };
}

function sizeOf(output: ExecuteOutput): number {
  return resultBytes(toolResult(output));
}

describe("runLimitsFor", () => {
  it("gives the result a quarter and console output an eighth of the output limit", () => {
    expect(runLimitsFor(65_536)).toEqual({ resultBytes: 16_384, outputBytes: 8_192 });
  });

  it("never raises the sandbox's own limits", () => {
    expect(runLimitsFor(16 * 1024 * 1024)).toEqual({
      resultBytes: MAX_RESULT_BYTES,
      outputBytes: MAX_OUTPUT_BYTES,
    });
  });
});

describe("buildExecuteOutput", () => {
  it("reads the console lines as rows, so a link a script prints row by row goes from each", () => {
    const fake = FAKE_OFFERS[1];
    const { rows } = wrapWithShortLastPiece(fake, "done");
    const run = runResult({ output: { lines: rows, truncated: false } });

    const output = buildExecuteOutput(run).untrusted.output;

    expect(output.at(-1)).toBe("[redacted] done");
    expect(findKeptPiece(output, fakePairingCode(fake))).toBeUndefined();
  });

  it("puts the result and output under untrusted, cleared of secrets, and counts the calls", () => {
    const run = runResult({
      outcome: { status: "completed", result: { link: PAIRING_LINK } },
      calls: [runCall(1), runCall(2, "running")],
      output: { lines: ["bell\u0007", `saw ${PAIRING_LINK}`], truncated: true },
    });

    const output = buildExecuteOutput(run);

    expect(output).toEqual({
      status: "completed",
      untrusted: { result: { link: "[redacted]" }, output: ["bell�", "saw [redacted]"] },
      outputTruncated: true,
      calls: [expect.objectContaining({ sequence: 1 }), expect.objectContaining({ sequence: 2 })],
      callCounts: { succeeded: 1, failed: 0, refused: 0, running: 1 },
      durationMs: 12,
    });
  });

  it("leaves the result out when the script returned nothing", () => {
    const output = buildExecuteOutput(runResult({ outcome: { status: "completed" } }));

    expect(output.untrusted).toEqual({ output: [] });
  });

  it("states a failure in fixed words, and the script's own words under untrusted", () => {
    const run = runResult({ outcome: failure("script_error", `Error: copy ${PAIRING_LINK}`) });

    const output = buildExecuteOutput(run);

    expect(output.error).toEqual({ code: "script_error", message: "The script threw an error." });
    expect(output.untrusted.scriptError).toBe("Error: copy [redacted]");
  });

  it.each(ONE_LINE_BREAKS)(
    "keeps a console line and the script's error words on one line: %s is U+FFFD",
    (_name, lineBreak) => {
      const lines = runResult({ output: { lines: [`first${lineBreak}second`], truncated: false } });
      const thrown = runResult({ outcome: failure("script_error", `Error: one${lineBreak}two`) });

      expect(buildExecuteOutput(lines).untrusted.output).toEqual(["first\uFFFDsecond"]);
      expect(buildExecuteOutput(thrown).untrusted.scriptError).toBe("Error: one\uFFFDtwo");
    },
  );

  it("gives no script words for a failure the engine words itself", () => {
    const output = buildExecuteOutput(runResult({ outcome: failure("deadline") }));

    expect(output).toMatchObject({
      status: "failed",
      error: { code: "deadline", message: "The script ran out of time." },
      untrusted: { output: [] },
    });
    expect(output.untrusted).not.toHaveProperty("scriptError");
  });
});

describe("fitExecuteOutput", () => {
  it("leaves an output that fits as it is", () => {
    const output = buildExecuteOutput(runResult({ calls: [runCall(1)] }));

    expect(fitExecuteOutput(output, 65_536)).toBe(output);
  });

  it("gives up console output first, then the calls' arguments, then the result", () => {
    const output = buildExecuteOutput(
      runResult({
        outcome: { status: "completed", result: "r".repeat(300) },
        calls: [runCall(1), runCall(2)],
        output: { lines: ["o".repeat(300)], truncated: false },
      }),
    );
    const withoutLines = {
      ...output,
      untrusted: { ...output.untrusted, output: [] },
      outputTruncated: true,
    };
    const withoutArguments = {
      ...withoutLines,
      calls: withoutLines.calls.map(({ untrusted: _arguments, ...call }) => call),
      argumentsOmitted: true,
    };

    const first = fitExecuteOutput(output, sizeOf(withoutLines));
    const second = fitExecuteOutput(output, sizeOf(withoutArguments));
    const third = fitExecuteOutput(output, sizeOf(withoutArguments) - 1);

    expect(first.untrusted).toEqual({ result: "r".repeat(300), output: [] });
    expect(first.outputTruncated).toBe(true);
    expect(second.argumentsOmitted).toBe(true);
    expect(second.untrusted.result).toBe("r".repeat(300));
    expect(third.resultOmitted).toBe(true);
    expect(third.untrusted).toEqual({ output: [] });
    expect(third.calls).toHaveLength(2);
  });

  it("keeps the most calls from the start that fit, and counts every call", () => {
    const calls = Array.from({ length: 40 }, (_, index) => runCall(index + 1));
    const output = buildExecuteOutput(runResult({ calls }));

    const fitted = fitExecuteOutput(output, 4_096);

    expect(sizeOf(fitted)).toBeLessThanOrEqual(4_096);
    expect(fitted.calls.length).toBeGreaterThan(0);
    expect(fitted.calls.length + (fitted.omittedCallCount ?? 0)).toBe(40);
    expect(fitted.calls.map((call) => call.sequence)).toEqual(
      calls.slice(0, fitted.calls.length).map((call) => call.sequence),
    );
    expect(fitted.callCounts.succeeded).toBe(40);
    const oneMore = { ...fitted, calls: output.calls.slice(0, fitted.calls.length + 1) };
    expect(sizeOf(oneMore)).toBeGreaterThan(4_096);
  });

  it("fits the smallest output limit the server accepts, a script error and all", () => {
    const run = runResult({
      outcome: failure("script_error", "x".repeat(600)),
      calls: [runCall(1), runCall(2)],
    });

    const fitted = fitExecuteOutput(buildExecuteOutput(run), MIN_OUTPUT_LIMIT_BYTES);

    expect(sizeOf(fitted)).toBeLessThanOrEqual(MIN_OUTPUT_LIMIT_BYTES);
    expect(fitted).toMatchObject({
      status: "failed",
      error: { code: "script_error" },
      resultOmitted: true,
      callCounts: { succeeded: 2 },
    });
  });
});
