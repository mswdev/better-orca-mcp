/**
 * How much of a script's call arguments `orca_execute` clears of secrets. The record keeps every
 * call's arguments, refused calls included, up to 64 KiB of JSON each for up to 100 calls, and the
 * report shows them only when they fit the output limit, in both copies of the result. So what the
 * report would give the redactor (`argumentsToRedact`, a command's secret flag values masked) is
 * measured before any is redacted: when its JSON is longer than the output limit the arguments are
 * left out unread, since redacted they would have to lose more than half to fit. An `orca.run`
 * call's parameter values are never shown (the report keeps their names) and the redactor reads
 * each value of an object on its own, so when that is over the budget it is measured again with
 * those values already left out, which changes nothing the report shows.
 */
import type { HostCallRecord } from "../../sandbox/engine/call-ledger.js";
import type { JsonValue } from "../../sandbox/json-data.js";
import { argumentsToRedact, RUN_ARGUMENTS_INDEX, withParameterNamesOnly } from "./call-report.js";

/**
 * The calls whose arguments may be redacted for the report, measured against the output limit.
 * Measuring stops at the first call past the budget, so it reads at most the budget and one call
 * in each of its two passes.
 *
 * @param calls - The record's calls, in order.
 * @param limitBytes - The server's output limit; the arguments' JSON may be at most this long.
 * @returns The calls as they are when their arguments are within the budget; else with each
 *   `orca.run` call's parameter values left out, when that is within it; else `undefined`.
 */
export function callsWithinBudget(
  calls: readonly HostCallRecord[],
  limitBytes: number,
): readonly HostCallRecord[] | undefined {
  if (isWithinBudget(calls, limitBytes)) {
    return calls;
  }
  const named = calls.map(withRunParameterNamesOnly);
  return isWithinBudget(named, limitBytes) ? named : undefined;
}

/**
 * A call without its arguments, for a report that leaves them out.
 *
 * @param call - A call from the record.
 * @returns The call with no `arguments`.
 */
export function withoutCallArguments(call: HostCallRecord): HostCallRecord {
  const { arguments: _arguments, ...rest } = call;
  return rest;
}

/**
 * How many characters of a call's arguments the report gives the redactor, as JSON.
 *
 * @param call - A call from the record.
 * @returns The length of what `argumentsToRedact` gives for it; 0 for a call with no arguments.
 */
export function charactersToRedact(call: HostCallRecord): number {
  if (call.arguments === undefined) {
    return 0;
  }
  return JSON.stringify(argumentsToRedact(call, call.arguments)).length;
}

/** Whether what the report gives the redactor is at most `budget` characters in all. */
function isWithinBudget(calls: readonly HostCallRecord[], budget: number): boolean {
  let total = 0;
  for (const call of calls) {
    total += charactersToRedact(call);
    if (total > budget) {
      return false;
    }
  }
  return true;
}

/** An `orca.run` call with its parameter values left out, as the report shows it; others as they are. */
function withRunParameterNamesOnly(call: HostCallRecord): HostCallRecord {
  if (call.function !== "run" || call.arguments === undefined) {
    return call;
  }
  const args = call.arguments.map((value, index) =>
    // The names-only object holds the same keys and a marker string for each value: still data.
    index === RUN_ARGUMENTS_INDEX ? (withParameterNamesOnly(value) as JsonValue) : value,
  );
  return { ...call, arguments: args };
}
