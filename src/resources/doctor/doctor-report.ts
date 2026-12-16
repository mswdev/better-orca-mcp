/**
 * The parts of `orca://doctor` in fixed words. Nothing here quotes Orca or names a path: a
 * failed check is described from its code, the data directory from the state of each part.
 */
import type { DataDirectoryState, DataLayoutState } from "../../config/data-layout.js";
import type { Target } from "../../fleet/target.js";
import type { TargetHealth } from "../../fleet/target-health.js";
import { isHealthy } from "../../fleet/target-health-check.js";
import { describeTargetProblem } from "../../policy/access/doctor-checks.js";
import type { TargetHealthCheck } from "../../policy/access/operations/target-health.js";

/** One target as the doctor reports it. */
export interface DoctorTargetItem {
  readonly name: string;
  readonly kind: Target["kind"];
  readonly healthy?: boolean;
  readonly reachable?: boolean;
  readonly authenticated?: boolean;
  readonly protocolCompatible?: boolean;
  readonly orcaVersion?: string;
  readonly newerThanPinnedRelease?: boolean;
  /** Why the target is not healthy: the failure's code and fixed words for it. */
  readonly problem?: { readonly code: string; readonly words: string };
  /**
   * The check did not run: the policy gate refused it, or (`not_asked`) this server had no free
   * slot for an Orca CLI process in time. Its reason and the words a tool would use.
   */
  readonly notChecked?: { readonly reason: string; readonly message: string };
}

/** The data directory as the doctor reports it. */
export type DataDirectoryReport =
  | { readonly configured: false; readonly words: string }
  | {
      readonly configured: true;
      readonly ok: boolean;
      readonly states: DataLayoutState;
      readonly words: string;
    };

/** What each part of the data layout holds, for the words. */
const PART_LABELS: Readonly<Record<keyof DataLayoutState, string>> = {
  root: "the data directory",
  orca: "its orca subdirectory (saved pairings)",
  audit: "its audit subdirectory (the audit log)",
  oauth: "its oauth subdirectory (the OAuth store)",
};

/** What each state other than `private` means. */
const STATE_WORDS: Readonly<Record<Exclude<DataDirectoryState, "private">, string>> = {
  too_open: "others may read or enter it, but it holds secrets: restrict it to mode 0700",
  missing: "is missing; the server creates it at start, so it was removed or never created",
  not_a_directory: "is not a directory",
  unreadable: "could not be examined by the server's user",
};

/** The words for an unset data directory. */
export const DATA_DIRECTORY_NOT_SET =
  "ORCA_MCP_DATA_DIR is not set, so audit records go to the server's log only, not to an audit file.";

/** The words for a data directory whose every part is private. */
export const DATA_DIRECTORY_PRIVATE =
  "The data directory and its orca, audit and oauth subdirectories exist, and only the server's user may enter them.";

/**
 * The data directory's report from the state of its parts.
 *
 * @param states - From `inspectDataLayout`, or `undefined` when no data directory is set.
 * @returns The report, with words naming each part that is not private.
 */
export function describeDataDirectory(states: DataLayoutState | undefined): DataDirectoryReport {
  if (states === undefined) {
    return { configured: false, words: DATA_DIRECTORY_NOT_SET };
  }
  const problems = (Object.keys(PART_LABELS) as (keyof DataLayoutState)[]).flatMap((part) => {
    const state = states[part];
    return state === "private" ? [] : [`${PART_LABELS[part]} ${STATE_WORDS[state]}`];
  });
  if (problems.length === 0) {
    return { configured: true, ok: true, states, words: DATA_DIRECTORY_PRIVATE };
  }
  return { configured: true, ok: false, states, words: `${problems.join("; ")}.` };
}

/**
 * Each target as the doctor reports it, in the order given.
 *
 * @param targets - The targets checked.
 * @param checks - One check per target, from `checkTargetHealth`.
 * @returns The items.
 */
export function toDoctorTargets(
  targets: readonly Target[],
  checks: readonly TargetHealthCheck[],
): DoctorTargetItem[] {
  const fields = new Map(checks.map((check) => [check.target, toCheckFields(check)]));
  // Every target has a check; spreading a missing one would add nothing.
  return targets.map((target) => ({
    name: target.name,
    kind: target.kind,
    ...fields.get(target.name),
  }));
}

/** A check's fields: the health in fixed words, or the gate's refusal. */
function toCheckFields(check: TargetHealthCheck): Omit<DoctorTargetItem, "name" | "kind"> {
  if (!check.checked) {
    return { notChecked: { reason: check.reason, message: check.message } };
  }
  return toHealthFields(check.health);
}

/** Health without Orca's message: the error is replaced by fixed words for its code. */
function toHealthFields(health: TargetHealth): Omit<DoctorTargetItem, "name" | "kind"> {
  const { error } = health;
  return {
    healthy: isHealthy(health),
    reachable: health.reachable,
    authenticated: health.authenticated,
    ...(health.protocolCompatible === undefined
      ? {}
      : { protocolCompatible: health.protocolCompatible }),
    ...(health.orcaVersion === undefined ? {} : { orcaVersion: health.orcaVersion }),
    ...(health.catalogOlderThanRuntime === undefined
      ? {}
      : { newerThanPinnedRelease: health.catalogOlderThanRuntime }),
    ...(error === undefined
      ? {}
      : { problem: { code: error.code, words: describeTargetProblem(error.code) } }),
  };
}
