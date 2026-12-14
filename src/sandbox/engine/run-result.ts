/**
 * What a run returns: how the script ended, the record of its host calls and its console output.
 * Every failure has a fixed code and client-safe words; the only words a script supplies are the
 * description of what it threw, which are redacted and bounded.
 */
import { toErrorMessage } from "../../policy/access/untrusted-text.js";
import { type JsonValue, readJsonText } from "../json-data.js";
import type { SandboxLimits } from "../limits.js";
import type { GuestOutcome } from "../protocol.js";
import type { HostCallRecord } from "./call-ledger.js";

/** Why a run did not complete. */
export type SandboxFailureCode =
  /** The script is larger than the limit; it was not run. */
  | "script_too_large"
  /** The server already runs as many scripts as it allows. */
  | "busy"
  /** The engine could not be loaded or started. */
  | "sandbox_unavailable"
  /** The script does not compile. */
  | "syntax_error"
  /** The script threw, or its promise rejected. */
  | "script_error"
  /** The script used more memory than the limit. */
  | "memory_limit"
  /** The script nested calls deeper than the stack allows. */
  | "stack_limit"
  /** The script ran out of time. */
  | "deadline"
  /** The script asked for more host calls than the limit. */
  | "host_call_limit"
  /** The script waits on a promise nothing can settle. */
  | "unsettled"
  /** The script's result is larger than the limit. */
  | "result_too_large"
  /** The script's result is not JSON data, or nests too deep. */
  | "result_not_data"
  /** The engine broke, or its worker sent something the server does not accept. */
  | "sandbox_failed"
  /** The caller cancelled the run. */
  | "cancelled";

/** How a run ended. */
export type SandboxOutcome =
  /** The script returned; `result` is its value, absent when it returned nothing. */
  | { readonly status: "completed"; readonly result?: JsonValue }
  | { readonly status: "failed"; readonly code: SandboxFailureCode; readonly message: string };

/** The script's console output. */
export interface SandboxOutput {
  /** One entry per `console.log` call, in order. */
  readonly lines: readonly string[];
  /** True when output went past the limit and the rest was dropped. */
  readonly truncated: boolean;
}

/** Everything a run returns. */
export interface SandboxRunResult {
  readonly outcome: SandboxOutcome;
  /** Every host call the script asked for, in order. */
  readonly calls: readonly HostCallRecord[];
  readonly output: SandboxOutput;
  /** How long the run took, in milliseconds, from the start of the script. */
  readonly durationMs: number;
}

/** The words of every failure the engine reports by itself. */
const FAILURE_MESSAGES: Readonly<Record<SandboxFailureCode, string>> = {
  script_too_large: "The script is larger than the sandbox allows.",
  busy: "The server is running as many scripts as it allows. Try again shortly.",
  sandbox_unavailable: "The sandbox could not start.",
  syntax_error: "The script does not compile.",
  script_error: "The script threw an error.",
  memory_limit: "The script used more memory than the sandbox allows.",
  stack_limit: "The script nested calls deeper than the sandbox allows.",
  deadline: "The script ran out of time.",
  host_call_limit: "The script asked for more calls than the sandbox allows.",
  unsettled: "The script waits on a promise that nothing can settle.",
  result_too_large: "The script's result is larger than the sandbox allows.",
  result_not_data: "The script's result is not JSON data within the sandbox's depth limit.",
  sandbox_failed: "The sandbox stopped working while it ran the script.",
  cancelled: "The run was cancelled.",
};

/**
 * The engine's fixed words for a failure code, without anything the script wrote.
 *
 * @param code - Why the run failed.
 * @returns One sentence.
 */
export function failureWords(code: SandboxFailureCode): string {
  return FAILURE_MESSAGES[code];
}

/** A run that did not reach the engine: no calls, no output. */
const NO_OUTPUT: SandboxOutput = { lines: [], truncated: false };

/**
 * A failed outcome with the engine's fixed words, or with the script's own description of an
 * error, redacted and bounded.
 *
 * @param code - Why the run failed.
 * @param scriptError - What the script threw, as `name: message`, for the codes that carry it.
 * @returns The outcome.
 */
export function failure(code: SandboxFailureCode, scriptError?: string): SandboxOutcome {
  const message = scriptError === undefined ? FAILURE_MESSAGES[code] : toErrorMessage(scriptError);
  return { status: "failed", code, message };
}

/**
 * The result of a run that ended before the engine started.
 *
 * @param code - Why.
 * @returns A result with no calls and no output.
 */
export function failedBeforeStart(code: SandboxFailureCode): SandboxRunResult {
  return { outcome: failure(code), calls: [], output: NO_OUTPUT, durationMs: 0 };
}

/**
 * The outcome of a script as its worker reported it, checked against the run's limits.
 *
 * @param guest - What the worker reported.
 * @param limits - The run's limits; the result is read under its size and depth bounds.
 * @returns The outcome. `stopped` only happens when the server stopped the run, which keeps its
 *   own reason; reported on its own, it means the worker broke the protocol.
 */
export function outcomeOfGuest(guest: GuestOutcome, limits: SandboxLimits): SandboxOutcome {
  switch (guest.status) {
    case "returned":
      return guest.result === undefined
        ? { status: "completed" }
        : readResult(guest.result, limits);
    case "unreadable_result":
      return failure(guest.problem === "too_large" ? "result_too_large" : "result_not_data");
    case "threw":
      return threwOutcome(guest);
    case "syntax_error":
      return failure("syntax_error", guest.error);
    case "unsettled":
      return failure("unsettled");
    case "crashed":
      return failure(guest.cause === "stack" ? "stack_limit" : "sandbox_failed");
    case "setup_failed":
      return failure("sandbox_unavailable");
    case "stopped":
      return failure("sandbox_failed");
  }
}

/** The script threw: an engine limit, or its own error. */
function threwOutcome(guest: Extract<GuestOutcome, { status: "threw" }>): SandboxOutcome {
  if (guest.limit === "memory") {
    return failure("memory_limit");
  }
  return guest.limit === "stack" ? failure("stack_limit") : failure("script_error", guest.error);
}

/** Reads the script's result under the result bounds. */
function readResult(text: string, limits: SandboxLimits): SandboxOutcome {
  const read = readJsonText(text, { maxBytes: limits.resultBytes, maxDepth: limits.valueDepth });
  if (read.ok) {
    return { status: "completed", result: read.value };
  }
  return failure(read.problem === "too_large" ? "result_too_large" : "result_not_data");
}
