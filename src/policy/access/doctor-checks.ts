/**
 * What the operator `doctor` command and the `orca://doctor` resource share: the Orca CLI's
 * version read once in a while and compared with the pinned release, and fixed words for each
 * way a target's health check can fail. The words never quote Orca, whose messages can name
 * paths on the operator's machine.
 */
import { type CliVersionReading, sharedCliVersionProbe } from "../../backend/cli/cli-version.js";
import {
  DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  type OrcaBackendErrorCode,
} from "../../backend/errors.js";
import { isNewerVersion } from "../../fleet/target-health-check.js";
import { TargetListingError } from "./target-resolution.js";

export type { CliVersionReading } from "../../backend/cli/cli-version.js";

/** Reads the Orca CLI's version; injected so tests start no process. */
export type CliVersionReader = () => Promise<CliVersionReading>;

/**
 * The process-wide reader of the configured Orca CLI's version. It is not a call through the
 * policy gate: it names no target and reaches no runtime (see `backend/cli/cli-version.ts` for
 * why that is safe, and for how rarely it starts a process).
 *
 * @param cliPath - `ORCA_CLI_PATH`, or `undefined` for the CLI on `PATH`.
 * @returns A reader that shares the process-wide cache.
 */
export function orcaCliVersionReader(cliPath: string | undefined): CliVersionReader {
  const probe = sharedCliVersionProbe(cliPath);
  return () => probe.read();
}

/** How the CLI's version compares with the pinned release. */
export type PinComparison = "same" | "newer" | "older" | "unknown";

/** The Orca CLI as `doctor` reports it. */
export interface OrcaCliCheck {
  /** The CLI could be started. */
  readonly found: boolean;
  /** The release it reported, when it reported one. */
  readonly version?: string;
  /** The release this server was built and tested against. */
  readonly pinnedVersion: string;
  /** How {@link OrcaCliCheck.version} compares with {@link OrcaCliCheck.pinnedVersion}. */
  readonly comparedWithPin: PinComparison;
  /** What that means, in one or two sentences. */
  readonly words: string;
}

/**
 * Compares the CLI's reading with the pinned release and says what a difference means.
 *
 * @param reading - What the CLI said about its version.
 * @param pinnedVersion - `version` in `orca-pin.json`.
 * @returns The check, with its words.
 * @example checkOrcaCli({ status: "found", version: "1.4.302" }, "1.4.302").comparedWithPin // "same"
 */
export function checkOrcaCli(reading: CliVersionReading, pinnedVersion: string): OrcaCliCheck {
  if (reading.status === "not_found") {
    const words =
      "The Orca CLI could not be started. Install Orca, or set ORCA_CLI_PATH to its CLI.";
    return { found: false, pinnedVersion, comparedWithPin: "unknown", words };
  }
  if (reading.status === "unreadable") {
    const words = `The Orca CLI started but did not report a release version, so it cannot be compared with ${pinnedVersion}, the release this server was built for.`;
    return { found: true, pinnedVersion, comparedWithPin: "unknown", words };
  }
  const comparedWithPin = compareWithPin(reading.version, pinnedVersion);
  const words = describeComparison(reading.version, pinnedVersion, comparedWithPin);
  return { found: true, version: reading.version, pinnedVersion, comparedWithPin, words };
}

/** Same, newer or older; both are release versions, so the comparison always succeeds. */
function compareWithPin(version: string, pinnedVersion: string): PinComparison {
  if (isNewerVersion(version, pinnedVersion) === true) {
    return "newer";
  }
  return isNewerVersion(pinnedVersion, version) === true ? "older" : "same";
}

/** The words for a CLI that reported its release. */
function describeComparison(
  version: string,
  pinnedVersion: string,
  comparison: PinComparison,
): string {
  const pinned = `${pinnedVersion}, the release this server was built and tested against`;
  if (comparison === "newer") {
    return `Orca CLI ${version} is newer than ${pinned}. Commands added since are unclassified, so only the full tier may run them, and Orca may behave differently from what was tested.`;
  }
  if (comparison === "older") {
    return `Orca CLI ${version} is older than ${pinned}. Some commands this server knows may be missing, and Orca may behave differently from what was tested.`;
  }
  return `Orca CLI ${version}: the release this server was built and tested against.`;
}

/**
 * Fixed words for each code a target's health check fails with. Orca's own message is never
 * used: it can name a path on the operator's machine or a target's address.
 */
const TARGET_PROBLEM_WORDS: ReadonlyMap<string, string> = new Map([
  [
    "target_unreachable",
    "Orca on this target could not be reached: it is not running, or the network path to it is down.",
  ],
  [
    "target_unauthenticated",
    "The target refused this server's pairing: pair it again with a new pairing code.",
  ],
  [
    "incompatible_protocol",
    "The target speaks a protocol version this server does not support: update Orca on the target or this server.",
  ],
  ["timeout", "The target did not answer within ORCA_MCP_TARGET_TIMEOUT_MS."],
  ["not_supported", "The target's Orca does not support the status check."],
  ["cancelled", "The check was cancelled before the target answered."],
]);

/** The words for any other failure. */
const OTHER_TARGET_PROBLEM = "The status check failed; the audit log records the failed call.";

/**
 * Says what a failed health check means, from its code alone.
 *
 * @param code - The health error's code, for example `target_unreachable`.
 * @returns One sentence.
 */
export function describeTargetProblem(code: string): string {
  return TARGET_PROBLEM_WORDS.get(code) ?? OTHER_TARGET_PROBLEM;
}

/** Why the targets could not be listed, in fixed words. */
export interface ListingFailure {
  /** The backend's code, or `internal`. */
  readonly code: OrcaBackendErrorCode;
  /** The code's standard sentence, never the failure's own message, which can quote Orca. */
  readonly words: string;
}

/**
 * Says why the targets could not be listed, from the failure's code alone.
 *
 * @param error - What `listVisibleTargets` threw: a `TargetListingError`, or anything else,
 *   which counts as `internal`.
 * @returns The code and its words.
 */
export function describeListingFailure(error: unknown): ListingFailure {
  const code = error instanceof TargetListingError ? error.code : "internal";
  return {
    code,
    words: `The targets could not be listed. ${DEFAULT_ORCA_BACKEND_ERROR_MESSAGES[code]}`,
  };
}
