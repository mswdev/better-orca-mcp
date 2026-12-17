/**
 * Turns a sandbox run into the tool's output, and fits it into the server's output limit
 * (`ORCA_MCP_OUTPUT_LIMIT_BYTES`), which bounds every tool result. The record of calls is the
 * truth of what the script did on other machines, so it is the last thing given up: console
 * output goes first, then the calls' arguments, then the result, and only then calls from the
 * end, while `callCounts` always counts every call. Arguments too long to fit are left out before
 * they are redacted (`argument-budget.ts`).
 */
import { boundText, MAX_ERROR_MESSAGE_LENGTH } from "../../policy/access/untrusted-text.js";
import { redactContentText, redactLines, redactValue } from "../../redaction.js";
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import {
  failureWords,
  type SandboxFailureCode,
  type SandboxOutcome,
  type SandboxRunResult,
} from "../../sandbox/engine/run-result.js";
import { MAX_OUTPUT_BYTES, MAX_RESULT_BYTES, type SandboxLimits } from "../../sandbox/limits.js";
import { resultBytes, toolResult } from "../_shared/tool-result.js";
import { callsWithinBudget, withoutCallArguments } from "./argument-budget.js";
import { toExecuteCall } from "./call-report.js";
import type { ExecuteCall, ExecuteOutput } from "./execute-schema.js";

/**
 * The share of the output limit a script's result may take: a quarter. The result is sent twice
 * (structured and as text), which leaves the other half of each copy for the calls and output.
 */
const RESULT_SHARE_DIVISOR = 4;

/** The share of the output limit console output may take: an eighth, for progress notes. */
const OUTPUT_SHARE_DIVISOR = 8;

/**
 * The sandbox limits one run gets from the output limit: its result and console output fit
 * within it, so a script that keeps to them always gets its result back with its calls.
 *
 * @param outputLimitBytes - The server's output limit.
 * @returns The result and output limits, each at most the sandbox's own.
 * @example runLimitsFor(65_536) // { resultBytes: 16_384, outputBytes: 8_192 }
 */
export function runLimitsFor(
  outputLimitBytes: number,
): Pick<SandboxLimits, "resultBytes" | "outputBytes"> {
  return {
    resultBytes: Math.min(MAX_RESULT_BYTES, Math.floor(outputLimitBytes / RESULT_SHARE_DIVISOR)),
    outputBytes: Math.min(MAX_OUTPUT_BYTES, Math.floor(outputLimitBytes / OUTPUT_SHARE_DIVISOR)),
  };
}

/** Makes one call's report, redacting its arguments: `toExecuteCall`. */
export type CallReporter = (record: HostCallRecord) => ExecuteCall;

/** How a run's output is made to fit. */
export interface ExecuteOutputFit {
  /** The server's output limit. */
  readonly limitBytes: number;
  /** Makes each call's report; `toExecuteCall` unless a test counts what it redacts. */
  readonly reportCall?: CallReporter;
}

/**
 * The tool's output for a run, fitted into the output limit. The calls' arguments are redacted
 * only when they are within the budget (`callsWithinBudget`); otherwise they are left out unread,
 * with the console output, as the fit would leave them out.
 *
 * @param run - What the engine returned.
 * @param fit - The output limit, and the call reporter.
 * @returns The fitted output.
 */
export function toExecuteOutput(run: SandboxRunResult, fit: ExecuteOutputFit): ExecuteOutput {
  const report = fit.reportCall ?? toExecuteCall;
  const calls = callsWithinBudget(run.calls, fit.limitBytes);
  if (calls !== undefined) {
    return fitExecuteOutput(buildExecuteOutput({ ...run, calls }, report), fit.limitBytes);
  }
  const bare = buildExecuteOutput({ ...run, calls: run.calls.map(withoutCallArguments) }, report);
  return fitExecuteOutput(withoutArguments(withoutConsoleOutput(bare)), fit.limitBytes);
}

/**
 * The tool's output for a run, before it is fitted.
 *
 * @param run - What the engine returned.
 * @param reportCall - Makes each call's report; `toExecuteCall` by default.
 * @returns The output: the result, console lines and the script's error text under `untrusted`
 *   (secrets removed at the content level), every call, and how the run ended in fixed words.
 */
export function buildExecuteOutput(
  run: SandboxRunResult,
  reportCall: CallReporter = toExecuteCall,
): ExecuteOutput {
  const calls = run.calls.map(reportCall);
  return {
    status: run.outcome.status,
    ...errorField(run.outcome),
    untrusted: {
      ...resultField(run),
      output: toUntrustedLines(run.output.lines),
      ...scriptErrorField(run),
    },
    outputTruncated: run.output.truncated,
    calls,
    callCounts: countCalls(calls),
    durationMs: Math.round(run.durationMs),
  };
}

/** Why the run did not complete, in the engine's fixed words for the code. */
function errorField(outcome: SandboxOutcome): Pick<ExecuteOutput, "error"> {
  if (outcome.status !== "failed") {
    return {};
  }
  return { error: { code: outcome.code, message: failureWords(outcome.code) } };
}

/**
 * The console lines, cleared of secrets at the content level as consecutive rows (a script that
 * prints a screen row by row must not leave a wrapped link's pieces), with control characters
 * replaced. They are not cut: the engine already bounds all output together.
 */
function toUntrustedLines(lines: readonly string[]): string[] {
  return redactLines(lines, "content").map((line) => boundText(line, line.length));
}

/** The script's result, cleared of secrets, when it returned one. */
function resultField(run: SandboxRunResult): { result?: unknown } {
  if (run.outcome.status !== "completed" || run.outcome.result === undefined) {
    return {};
  }
  return { result: redactValue(run.outcome.result, "content") };
}

/** The codes whose message is the script's own description of what went wrong. */
const SCRIPT_WORDED_CODES: ReadonlySet<SandboxFailureCode> = new Set([
  "script_error",
  "syntax_error",
]);

/**
 * The script's own words for what it threw or why it does not compile. For those two codes the
 * engine's message is the script's description, already redacted and bounded; every other code
 * has the engine's fixed words, which `error` carries.
 */
function scriptErrorField(run: SandboxRunResult): { scriptError?: string } {
  const { outcome } = run;
  if (outcome.status !== "failed" || !SCRIPT_WORDED_CODES.has(outcome.code)) {
    return {};
  }
  return { scriptError: boundText(redactContentText(outcome.message), MAX_ERROR_MESSAGE_LENGTH) };
}

/** How many calls ended each way. */
function countCalls(calls: readonly ExecuteCall[]): ExecuteOutput["callCounts"] {
  const counts = { succeeded: 0, failed: 0, refused: 0, running: 0 };
  for (const call of calls) {
    counts[call.status] += 1;
  }
  return counts;
}

/** The output without its console lines, marked as cut. */
function withoutConsoleOutput(output: ExecuteOutput): ExecuteOutput {
  return {
    ...output,
    untrusted: { ...output.untrusted, output: [] },
    outputTruncated: output.outputTruncated || output.untrusted.output.length > 0,
  };
}

/** The output without the calls' arguments, marked as left out. */
function withoutArguments(output: ExecuteOutput): ExecuteOutput {
  return {
    ...output,
    calls: output.calls.map(({ untrusted: _arguments, ...call }) => call),
    argumentsOmitted: true,
  };
}

/** The output without the script's result, marked as left out. */
function withoutResult(output: ExecuteOutput): ExecuteOutput {
  return { ...output, untrusted: { output: [] }, resultOmitted: true };
}

/** Each way of making an output smaller, applied in turn until it fits. */
const REDUCTIONS: readonly ((output: ExecuteOutput) => ExecuteOutput)[] = [
  withoutConsoleOutput,
  withoutArguments,
  withoutResult,
];

/**
 * Fits an output into the output limit.
 *
 * @param output - The whole output.
 * @param limitBytes - The server's output limit.
 * @returns The output as it is when it fits; else with console output, then the calls'
 *   arguments, then the result left out, each marked; and last with only as many calls from the
 *   start as fit, the rest counted in `omittedCallCount`.
 */
export function fitExecuteOutput(output: ExecuteOutput, limitBytes: number): ExecuteOutput {
  let fitted = output;
  for (const reduce of [(same: ExecuteOutput) => same, ...REDUCTIONS]) {
    fitted = reduce(fitted);
    if (fits(fitted, limitBytes)) {
      return fitted;
    }
  }
  return withFirstCalls(fitted, limitBytes);
}

/** The output with the most calls from the start that fit, the rest counted. */
function withFirstCalls(output: ExecuteOutput, limitBytes: number): ExecuteOutput {
  const keep = (count: number): ExecuteOutput => ({
    ...output,
    calls: output.calls.slice(0, count),
    omittedCallCount: output.calls.length - count,
  });
  let low = 0;
  let high = output.calls.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(keep(middle), limitBytes)) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return keep(low);
}

/** Whether the result for an output fits the limit, counting both copies. */
function fits(output: ExecuteOutput, limitBytes: number): boolean {
  return resultBytes(toolResult(output)) <= limitBytes;
}
