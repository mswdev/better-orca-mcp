import type { ReleaseComparison } from "./pinned-release.js";
import type { CapabilityReport } from "./runtime-capabilities.js";
import type { TargetName } from "./target.js";

/**
 * Health of one target, as `doctor` and the `orca_targets` tool report it. Every check that
 * could not run (for example because the target is unreachable) is left `undefined`.
 */
export interface TargetHealth {
  /** The target checked. */
  readonly target: TargetName;
  /** The target's Orca answered at all. */
  readonly reachable: boolean;
  /** The target accepted this server's pairing or local credentials. */
  readonly authenticated: boolean;
  /** Orca release the target reports, for example `1.4.302`. */
  readonly orcaVersion?: string;
  /** The target speaks a runtime protocol version this server supports. */
  readonly protocolCompatible?: boolean;
  /**
   * How {@link TargetHealth.orcaVersion} compares with the release this server was built against:
   * `unknown` when the target reported none this server can compare. Present when the target's
   * status was read, absent when the check failed.
   */
  readonly comparedWithPinnedRelease?: ReleaseComparison;
  /** What that comparison means, in this server's fixed words; absent for the same release. */
  readonly pinnedReleaseNote?: string;
  /**
   * The runtime capabilities this server depends on that the target lacks, in this server's names,
   * or `not_reported`. Present when the target's status was read, absent when the check failed.
   */
  readonly missingCapabilities?: CapabilityReport;
  /** Why a check failed, safe to show to a client. */
  readonly error?: TargetHealthError;
}

/** A client-safe description of a failed health check. */
export interface TargetHealthError {
  /** Stable machine-readable code, for example an `OrcaBackendError` code. */
  readonly code: string;
  /** This server's own words for the failure; never raw process output or Orca's text. */
  readonly message: string;
  /**
   * Orca's own explanation, as the target worded it, when it gave one: shown to a client only
   * under an `untrusted` key, and to the operator marked as Orca's.
   */
  readonly untrustedMessage?: string;
  /**
   * Orca's own error code, when the failure carries one. The health check reads it only to tell
   * whether the target answered (`healthFromFailure`); no reader shows it.
   */
  readonly orcaCode?: string;
  /**
   * The server never started the check, so the target was not asked (no slot for it came in
   * time): the failure says nothing about the target. Set only from this server's own flag.
   */
  readonly serverNeverStarted?: true;
}
