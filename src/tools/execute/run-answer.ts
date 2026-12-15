/**
 * What a script gets for one `orca.run` call, and what the call record keeps of it. The value is
 * Orca's answer, which `callCatalogOperation` has already cleared of secrets at the content level.
 * A denial keeps the gate's own fixed sentence; a failure gets this tool's fixed words, never the
 * backend's message, and Orca's own explanation only apart from them, under `untrusted`.
 */
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { findCliCommand } from "../../catalog/cli-catalog.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../../catalog/operation.js";
import type { CatalogCallOutcome } from "../../policy/access/catalog-call.js";
import type { HostAnswer, HostCallNote } from "../../sandbox/host.js";
import { EARLIER_STEPS_SENTENCE, mayHaveCompletedEarlierSteps } from "../_shared/action-errors.js";
import { failed, refusal, UNKNOWN_TARGET_WORDS } from "./failure-words.js";

/**
 * The facts every record of a call that reached the gate carries: the target, from the registry,
 * and the operation's canonical address when the catalog has it. An operation the catalog does
 * not have is named only by the script's own words, which the record keeps as untrusted arguments.
 */
function baseNote(outcome: CatalogCallOutcome): HostCallNote {
  const name = catalogedName(outcome.operation);
  if (name === undefined) {
    return { target: outcome.target };
  }
  const operation = formatOperationAddress({ surface: outcome.operation.surface, name });
  return { target: outcome.target, operation };
}

/** The operation's canonical name, when the catalog of its surface has it. */
function catalogedName(operation: OperationAddress): string | undefined {
  if (operation.surface === "rpc") {
    return getRpcCatalog().findMethod(operation.name)?.name;
  }
  return findCliCommand(operation)?.name;
}

/** The class field, only when there is a class. */
function classNote(operationClass: OperationClass | undefined): HostCallNote {
  return operationClass === undefined ? {} : { operationClass };
}

/**
 * The script's answer to one gated call.
 *
 * @param outcome - What `callCatalogOperation` returned.
 * @returns Orca's answer as the value; the gate's refusal as `policy_denied`; a failure in fixed
 *   words. The note records the target, the operation, the class the gate applied, its decision
 *   and, for a denial, the reason. A failed call is recorded as allowed when the gate applied a
 *   class before it failed; otherwise the record names no decision.
 */
export function toRunAnswer(outcome: CatalogCallOutcome): HostAnswer {
  const note = baseNote(outcome);
  switch (outcome.status) {
    case "succeeded":
      return {
        status: "succeeded",
        value: outcome.data,
        note: { ...note, ...classNote(outcome.operationClass), decision: "allowed" },
      };
    case "denied":
      return deniedAnswer(outcome, note);
    case "failed":
      return failedAnswer(outcome, note);
  }
}

/**
 * A failure. The record names the gate's decision only when the gate applied a class before the
 * call failed. A failure the target's Orca gave for an operation not classed `read` also says that
 * earlier steps may have completed ({@link EARLIER_STEPS_SENTENCE}).
 */
function failedAnswer(
  outcome: Extract<CatalogCallOutcome, { status: "failed" }>,
  note: HostCallNote,
): HostAnswer {
  const decided: HostCallNote = outcome.operationClass === undefined ? {} : { decision: "allowed" };
  const failedNote = { ...note, ...classNote(outcome.operationClass), ...decided };
  const mayHaveRun = mayHaveCompletedEarlierSteps(outcome.failure, outcome.operationClass);
  return failed(outcome.failure, failedNote, mayHaveRun ? EARLIER_STEPS_SENTENCE : undefined);
}

/**
 * A denial. A target outside the operator's allow-list is reported as an unknown target, without
 * its name or the reason, like every other target the caller may not use.
 */
function deniedAnswer(
  outcome: Extract<CatalogCallOutcome, { status: "denied" }>,
  note: HostCallNote,
): HostAnswer {
  if (outcome.reason === "target_not_allowed") {
    return refusal("unknown_target", UNKNOWN_TARGET_WORDS);
  }
  const deniedNote = {
    ...note,
    ...classNote(outcome.operationClass),
    decision: "denied",
    reason: outcome.reason,
  };
  return refusal("policy_denied", outcome.message, deniedNote);
}
