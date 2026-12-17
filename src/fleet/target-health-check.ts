import type { TargetName } from "./target.js";
import type { TargetHealth, TargetHealthError } from "./target-health.js";

/**
 * Reads a target's health from its `orca status --json` result, or from why that call failed.
 *
 * Orca reference (pinned commit): `getCliStatus` in `src/cli/runtime/client.ts:229-264` and
 * `CliStatusResult` in `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts`. A
 * paired target's status runs `noteVerifiedStatus` first, which refuses an incompatible protocol
 * (`src/cli/runtime/connection/remote-runtime-compat-gate.ts:108`), so a status that succeeds
 * proves the protocol compatible. A local status succeeds even when the runtime is down, with
 * `runtime.reachable: false`.
 */

/** An Orca release version, `major.minor.patch`. */
const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
/**
 * What a reported Orca version may look like to be kept: letters, digits, `.`, `+` and `-`, at
 * most 64 characters (release, prerelease and build versions). Anything else from the target is
 * left out of the health report rather than shown.
 */
const VERSION_LABEL = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

/** Failure codes that show the target's Orca answered, and so was reached. */
const ANSWERED_CODES: ReadonlySet<string> = new Set([
  "target_unauthenticated",
  "incompatible_protocol",
  "not_supported",
  "invalid_arguments",
  "orca_error",
]);

/**
 * Orca's code for a reply a client will not read (`reply_too_large`). This server gives it, with
 * the code `internal`, to an answer it dropped unread, for its size or because its memory for
 * answers was full (`REPLY_TOO_LARGE_CODE` in `backend/_shared/answer-limits.ts`, which this layer
 * cannot import; a test keeps the two equal). Such a failure shows that the target answered.
 */
export const DROPPED_ANSWER_ORCA_CODE = "reply_too_large";

/** The error for a local runtime that is not running. */
const RUNTIME_NOT_RUNNING: TargetHealthError = {
  code: "target_unreachable",
  message: "The target's Orca runtime is not running.",
};
/** The error for a status result this server cannot read. */
const UNREADABLE_STATUS: TargetHealthError = {
  code: "internal",
  message: "The target's status could not be read.",
};

/**
 * Health from a successful status call.
 *
 * @param target - The target checked.
 * @param status - The status call's result.
 * @param pinnedVersion - The Orca version the catalog was built from (`orca-pin.json`).
 * @returns Reachable, authenticated and compatible when the runtime answered; otherwise why not.
 */
export function healthFromStatus(
  target: TargetName,
  status: unknown,
  pinnedVersion: string,
): TargetHealth {
  const runtime = isRecord(status) ? status.runtime : undefined;
  if (!isRecord(runtime) || typeof runtime.reachable !== "boolean") {
    return { target, reachable: true, authenticated: true, error: UNREADABLE_STATUS };
  }
  if (!runtime.reachable) {
    return { target, reachable: false, authenticated: false, error: RUNTIME_NOT_RUNNING };
  }
  const orcaVersion = versionLabel(runtime.appVersion);
  const newer = orcaVersion === undefined ? undefined : isNewerVersion(orcaVersion, pinnedVersion);
  return {
    target,
    reachable: true,
    authenticated: true,
    protocolCompatible: true,
    ...(orcaVersion === undefined ? {} : { orcaVersion }),
    ...(newer === undefined ? {} : { catalogOlderThanRuntime: newer }),
  };
}

/**
 * Health from a failed status call.
 *
 * @param target - The target checked.
 * @param failure - The client-safe error the call failed with.
 * @returns What the failure shows: an unreachable target, a refused pairing (reachable, not
 *   authenticated), an incompatible protocol (authenticated, not compatible), an answer this
 *   server dropped unread (reachable and authenticated: the target answered), or another error.
 *   The error is the failure without Orca's code, which only decides whether the target answered.
 */
export function healthFromFailure(target: TargetName, failure: TargetHealthError): TargetHealth {
  const reachable = ANSWERED_CODES.has(failure.code) || isDroppedAnswer(failure);
  const authenticated = reachable && failure.code !== "target_unauthenticated";
  // Readers show the error as they did before Orca's code was carried to this check.
  const { orcaCode: _orcaCode, ...error } = failure;
  return {
    target,
    reachable,
    authenticated,
    ...(failure.code === "incompatible_protocol" ? { protocolCompatible: false } : {}),
    error,
  };
}

/** Whether a failure is an answer this server dropped unread: Orca answered the call. */
function isDroppedAnswer(failure: TargetHealthError): boolean {
  return failure.code === "internal" && failure.orcaCode === DROPPED_ANSWER_ORCA_CODE;
}

/**
 * Decides whether a target is healthy. A newer runtime than the catalog is a warning, not a fault.
 *
 * @param health - A health report.
 * @returns True when the target is reachable, authenticated, compatible and reported no error.
 */
export function isHealthy(health: TargetHealth): boolean {
  return (
    health.reachable &&
    health.authenticated &&
    health.protocolCompatible === true &&
    health.error === undefined
  );
}

/**
 * Compares two release versions.
 *
 * @param candidate - For example the runtime's `1.4.310`.
 * @param baseline - For example the pinned `1.4.302`.
 * @returns True when `candidate` is newer, false when not, `undefined` when either is not
 *   `major.minor.patch`.
 */
export function isNewerVersion(candidate: string, baseline: string): boolean | undefined {
  const first = parseVersion(candidate);
  const second = parseVersion(baseline);
  if (first === undefined || second === undefined) {
    return undefined;
  }
  if (first.major !== second.major) {
    return first.major > second.major;
  }
  if (first.minor !== second.minor) {
    return first.minor > second.minor;
  }
  return first.patch > second.patch;
}

/** The numbers of a `major.minor.patch` release version. */
interface ReleaseVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/** Splits a release version into its numbers, or returns `undefined` for any other form. */
function parseVersion(version: string): ReleaseVersion | undefined {
  const match = RELEASE_VERSION.exec(version.trim());
  if (match === null) {
    return undefined;
  }
  // The pattern has exactly three numeric groups.
  const [major, minor, patch] = match.slice(1).map(Number) as [number, number, number];
  return { major, minor, patch };
}

/** The reported version when it looks like one; `undefined` for anything else. */
function versionLabel(value: unknown): string | undefined {
  return typeof value === "string" && VERSION_LABEL.test(value) ? value : undefined;
}

/** True for a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
