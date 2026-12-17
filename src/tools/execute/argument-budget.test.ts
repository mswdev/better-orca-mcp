import { describe, expect, it } from "vitest";
import { RPC_VALUE_NOT_RECORDED } from "../../policy/engine/policy-gate.js";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import type { SandboxRunResult } from "../../sandbox/engine/run-result.js";
import type { JsonValue } from "../../sandbox/json-data.js";
import { MAX_ARGUMENT_BYTES, MAX_HOST_CALLS } from "../../sandbox/limits.js";
import { type RandomSource, seededRandom } from "../../test-support/redaction/random-text.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { callsWithinBudget, charactersToRedact, withoutCallArguments } from "./argument-budget.js";
import { toExecuteCall } from "./call-report.js";
import { buildExecuteOutput, fitExecuteOutput, toExecuteOutput } from "./execute-output.js";
import type { ExecuteCall } from "./execute-schema.js";

/** The server's default output limit. */
const DEFAULT_LIMIT_BYTES = 65_536;
/** JSON's two brackets and two quotes around one string argument. */
const ONE_STRING_FRAME = 4;
/** What the report shows of `rpcCall`'s arguments: the parameter's name, and a marker. */
const NAMES_ONLY_ARGUMENTS = [
  "alpha",
  "rpc:files.write",
  { params: { content: RPC_VALUE_NOT_RECORDED } },
];

/** A refused call whose arguments are the values given, as a script can make at once. */
function refusedCall(sequence: number, args: readonly JsonValue[]): HostCallRecord {
  return {
    sequence,
    function: "targets",
    arguments: args,
    status: "refused",
    startedAfterMs: 0,
    durationMs: 0,
    error: { code: "invalid_arguments", message: "orca.targets() takes no arguments." },
  };
}

/** An `orca.run` call of a runtime method with one parameter of the given length. */
function rpcCall(sequence: number, valueLength: number): HostCallRecord {
  const params = { content: "p".repeat(valueLength) };
  return { ...refusedCall(sequence, ["alpha", "rpc:files.write", { params }]), function: "run" };
}

/** A run that made these calls and returned a short result. */
function runWith(calls: readonly HostCallRecord[]): SandboxRunResult {
  return {
    outcome: { status: "completed", result: { ok: true } },
    calls,
    output: { lines: ["started"], truncated: false },
    durationMs: 1,
  };
}

/** A call reporter that counts the characters it gives the strict redaction, as JSON. */
class CountingReporter {
  characters = 0;

  readonly report = (record: HostCallRecord): ExecuteCall => {
    this.characters += charactersToRedact(record);
    return toExecuteCall(record);
  };
}

/** An `orca.run` call of a command with the arguments object given. */
function commandCall(sequence: number, operation: string, request: JsonValue): HostCallRecord {
  return { ...refusedCall(sequence, ["alpha", operation, request]), function: "run" };
}

/** The output as the tool built it before the budget: every call redacted, then fitted. */
function outputBeforeBudget(run: SandboxRunResult, limitBytes: number): string {
  return JSON.stringify(fitExecuteOutput(buildExecuteOutput(run), limitBytes));
}

/** Lower-case words of at most 10 letters: text no redaction rule removes. */
function randomWords(random: RandomSource, length: number): string {
  const words: string[] = [];
  let size = 0;
  while (size < length) {
    const word = "abcdefghij".slice(0, 1 + Math.floor(random() * 10));
    words.push(word);
    size += word.length + 1;
  }
  return words.join(" ").slice(0, length);
}

/** A random call: refused with a string, or `orca.run` with flags and maybe a parameter. */
function randomCall(random: RandomSource, sequence: number): HostCallRecord {
  const text = randomWords(random, Math.floor(random() * 2_500));
  if (random() < 0.5) {
    return refusedCall(sequence, [text]);
  }
  const request: { [key: string]: JsonValue } = {
    flags: { title: randomWords(random, Math.floor(random() * 300)) },
  };
  if (random() < 0.5) {
    request.params = { content: text };
  }
  if (random() < 0.5) {
    // `cookie set` has a secret flag, `value`, which the report masks before redacting.
    return commandCall(sequence, "cli:cookie set", { flags: { name: "session", value: text } });
  }
  return commandCall(sequence, "cli:x", request);
}

describe("callsWithinBudget", () => {
  it("keeps calls whose arguments are within the budget as they are", () => {
    const calls = [refusedCall(1, ["a".repeat(100)])];

    expect(callsWithinBudget(calls, 104)).toBe(calls);
  });

  it("measures an orca.run call again with its parameter values left out", () => {
    const calls = [rpcCall(1, 1_000)];

    const within = callsWithinBudget(calls, 200);

    expect(within?.[0]?.arguments).toEqual(NAMES_ONLY_ARGUMENTS);
  });

  it("counts nothing for a call whose arguments could not be read", () => {
    const calls = [withoutCallArguments(refusedCall(1, ["a"])), refusedCall(2, ["a".repeat(100)])];

    expect(callsWithinBudget(calls, 104)).toBe(calls);
  });

  it("gives nothing to redact when the arguments are over the budget either way", () => {
    expect(callsWithinBudget([refusedCall(1, ["a".repeat(100)])], 103)).toBeUndefined();
  });
});

describe("toExecuteOutput", () => {
  it("redacts nothing of 100 calls of 64 KiB arguments, and reports them as left out", () => {
    const filler = "x".repeat(MAX_ARGUMENT_BYTES - ONE_STRING_FRAME);
    const calls = Array.from({ length: MAX_HOST_CALLS }, (_, index) =>
      refusedCall(index + 1, [filler]),
    );
    const counter = new CountingReporter();

    const output = toExecuteOutput(runWith(calls), {
      limitBytes: DEFAULT_LIMIT_BYTES,
      reportCall: counter.report,
    });

    // Before the budget the reporter was given every call's arguments: 100 × 65,536 characters.
    expect(counter.characters).toBe(0);
    expect(output).toMatchObject({ argumentsOmitted: true, outputTruncated: true });
    expect(output.callCounts.refused).toBe(MAX_HOST_CALLS);
    expect(resultBytes(toolResult(output))).toBeLessThanOrEqual(DEFAULT_LIMIT_BYTES);
  });

  it("redacts only the parameter names of orca.run calls whose values are over the budget", () => {
    const calls = Array.from({ length: 3 }, (_, index) => rpcCall(index + 1, 30_000));
    const run = runWith(calls);
    const counter = new CountingReporter();

    const output = toExecuteOutput(run, {
      limitBytes: DEFAULT_LIMIT_BYTES,
      reportCall: counter.report,
    });

    expect(counter.characters).toBe(calls.length * JSON.stringify(NAMES_ONLY_ARGUMENTS).length);
    expect(JSON.stringify(output)).toBe(outputBeforeBudget(run, DEFAULT_LIMIT_BYTES));
    expect(output.calls[0]?.untrusted?.arguments).toEqual(NAMES_ONLY_ARGUMENTS);
  });

  it.each([
    ["a secret flag's long value", { flags: { name: "session", value: "v".repeat(30_000) } }],
    ["flags that are not text", { flags: { value: 1 }, positionals: ["x".repeat(30_000)] }],
  ])("measures what the report redacts: a command with %s", (_name, request) => {
    const calls = Array.from({ length: 3 }, (_, index) =>
      commandCall(index + 1, "cli:cookie set", request),
    );
    const run = runWith(calls);
    const counter = new CountingReporter();

    const output = toExecuteOutput(run, {
      limitBytes: DEFAULT_LIMIT_BYTES,
      reportCall: counter.report,
    });

    expect(output).not.toHaveProperty("argumentsOmitted");
    expect(JSON.stringify(output)).toBe(outputBeforeBudget(run, DEFAULT_LIMIT_BYTES));
    expect(counter.characters).toBeLessThan(DEFAULT_LIMIT_BYTES);
  });

  it("gives the output the tool gave before the budget, and redacts at most the limit", () => {
    const random = seededRandom(0xa11a5);
    const limits = [1_024, 4_096, 16_384, DEFAULT_LIMIT_BYTES];

    for (let round = 0; round < 200; round += 1) {
      const count = Math.floor(random() * 13);
      const calls = Array.from({ length: count }, (_, index) => randomCall(random, index + 1));
      const run = {
        ...runWith(calls),
        output: { lines: [randomWords(random, 400)], truncated: false },
      };
      const limitBytes = limits[Math.floor(random() * limits.length)] ?? DEFAULT_LIMIT_BYTES;
      const counter = new CountingReporter();

      const output = toExecuteOutput(run, { limitBytes, reportCall: counter.report });

      expect(JSON.stringify(output)).toBe(outputBeforeBudget(run, limitBytes));
      expect(counter.characters).toBeLessThanOrEqual(limitBytes);
    }
  });
});
