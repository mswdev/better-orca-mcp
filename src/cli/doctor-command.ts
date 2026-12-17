import type { BackendResult } from "../backend/backend.js";
import { describeBackendFailure } from "../backend/failure-description.js";
import { type FanOutResult, fanOut } from "../fleet/fan-out.js";
import type { ReleaseComparison } from "../fleet/pinned-release.js";
import { CAPABILITIES_NOT_REPORTED, type CapabilityReport } from "../fleet/runtime-capabilities.js";
import type { Target, TargetName } from "../fleet/target.js";
import type { TargetHealth } from "../fleet/target-health.js";
import { healthFromFailure, healthFromStatus, isHealthy } from "../fleet/target-health-check.js";
import { checkOrcaCli, type OrcaCliCheck } from "../policy/access/doctor-checks.js";
import {
  checkInstalledCli,
  type InstalledCliCheck,
} from "../policy/access/installed-cli/installed-words.js";
import { NOT_ASKED_MESSAGE, NOT_ASKED_REASON } from "../policy/access/operations/target-health.js";
import { parseOperatorOptions } from "./operator-arguments.js";
import { EXIT_FAILURE, EXIT_SUCCESS, type OperatorDependencies } from "./operator-context.js";
import { printable } from "./terminal-text.js";

/** `status` lists every runtime capability; allow it more room than a tool result gets. */
export const DOCTOR_STATUS_OUTPUT_LIMIT_BYTES = 1024 * 1024;

const STATUS_OPERATION = { surface: "cli", name: "status" } as const;

/**
 * `doctor [--json]`: reports the Orca CLI's version against the pinned release and its own command
 * list against the pinned catalog (a list that cannot be read is a warning, never a failure), then
 * checks every target with `orca status`, as many at once as this process's Orca CLI processes can start:
 * whether it is reachable, accepts this server's pairing, speaks a compatible protocol, how its
 * release compares with the pinned one, and which capabilities this server depends on it lacks. A
 * target this process never asked (no slot came in time) is
 * reported as not checked, and the command fails: the check is incomplete, not passed.
 * Human-readable by default.
 *
 * @param args - Arguments after `doctor`.
 * @param dependencies - Standard output, the registry, the backend, the CLI's version and command
 *   list readers, and the pinned version.
 * @returns Failure when any target is unhealthy or was not asked, else success (also when there
 *   are no targets).
 * @throws OperatorUsageError for a bad command line; OrcaBackendError when listing targets fails.
 */
export async function doctor(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const { json } = parseOperatorOptions(args, ["json"]);
  const cli = await checkCli(dependencies);
  const inventory = await dependencies.registry.inventory();
  const results = await fanOut(
    inventory.targets,
    (target, signal) => checkStatus(target, signal, dependencies),
    {
      timeoutMs: dependencies.targetTimeoutMs,
      concurrency: dependencies.doctorConcurrency,
      describeError: describeBackendFailure,
    },
  );
  const reports = results.map((result) => toReport(result, dependencies.pinnedOrcaVersion));
  dependencies.stdout.write(
    json ? `${JSON.stringify({ ...cli, targets: reports }, null, 2)}\n` : describe(cli, reports),
  );
  return reports.every(isPassed) ? EXIT_SUCCESS : EXIT_FAILURE;
}

/** The Orca CLI as `doctor` reports it: its release, and its own command list. */
interface CliChecks {
  readonly orcaCli: OrcaCliCheck;
  readonly installedCli: InstalledCliCheck;
}

/** Reads the CLI's version and its command list, and checks both against the pin. */
async function checkCli(dependencies: OperatorDependencies): Promise<CliChecks> {
  const [reading, installed] = await Promise.all([
    dependencies.readCliVersion(),
    dependencies.readInstalledCli(),
  ]);
  return {
    orcaCli: checkOrcaCli(reading, dependencies.pinnedOrcaVersion),
    installedCli: checkInstalledCli(installed),
  };
}

/** A target `doctor` did not ask: no slot for an Orca CLI process came within its time. */
interface NotAskedReport {
  readonly target: TargetName;
  readonly notChecked: { readonly reason: typeof NOT_ASKED_REASON; readonly message: string };
}

/** One target's line of the report: its health, or that it was not asked. */
type DoctorReport = TargetHealth | NotAskedReport;

/** One target's report from its fan-out result. */
function toReport(result: FanOutResult<BackendResult>, pinnedVersion: string): DoctorReport {
  if (!result.ok && result.error.serverNeverStarted === true) {
    const notChecked = { reason: NOT_ASKED_REASON, message: NOT_ASKED_MESSAGE };
    return { target: result.target, notChecked };
  }
  return toHealth(result, pinnedVersion);
}

/** Whether a target passed: checked, and healthy. */
function isPassed(report: DoctorReport): boolean {
  return !("notChecked" in report) && isHealthy(report);
}

/** Runs `status` on one target. */
function checkStatus(
  target: Target,
  signal: AbortSignal,
  dependencies: OperatorDependencies,
): Promise<BackendResult> {
  return dependencies.backend.call({
    target,
    operation: STATUS_OPERATION,
    args: { kind: "cli", positionals: [], flags: {} },
    options: {
      signal,
      timeoutMs: dependencies.targetTimeoutMs,
      outputLimitBytes: DOCTOR_STATUS_OUTPUT_LIMIT_BYTES,
    },
  });
}

/** One target's health from its fan-out result. */
function toHealth(result: FanOutResult<BackendResult>, pinnedVersion: string): TargetHealth {
  return result.ok
    ? healthFromStatus(result.target, result.value.data, pinnedVersion)
    : healthFromFailure(result.target, result.error);
}

/** The human-readable report: the CLI's two lines, then one line per target. */
function describe(cli: CliChecks, reports: readonly DoctorReport[]): string {
  const cliLine = `${cli.orcaCli.words}\n${cli.installedCli.words}\n`;
  if (reports.length === 0) {
    return `${cliLine}No targets.\n`;
  }
  return `${cliLine}${reports.map(describeOne).join("\n")}\n`;
}

/** One target's line: its health, or why it was not checked. */
function describeOne(report: DoctorReport): string {
  if ("notChecked" in report) {
    return `${report.target}: not checked, ${report.notChecked.message} The check is incomplete, not passed.`;
  }
  return describeHealth(report);
}

/** How a target's release compares with the pinned release, in the report's words. */
const RELEASE_WORDS: Readonly<Record<ReleaseComparison, string>> = {
  same: "the pinned release",
  older: "older than the pinned release",
  newer: "newer than the pinned release",
  unknown: "not comparable with the pinned release",
};

/**
 * A checked target's line, such as `harness: healthy, Orca 1.4.302, the pinned release`, and on
 * the next line what a different release means; its text is escaped.
 */
function describeHealth(health: TargetHealth): string {
  const parts = [isHealthy(health) ? "healthy" : "unhealthy"];
  if (health.orcaVersion !== undefined) {
    parts.push(`Orca ${printable(health.orcaVersion)}`);
  }
  if (health.comparedWithPinnedRelease !== undefined) {
    parts.push(RELEASE_WORDS[health.comparedWithPinnedRelease]);
  }
  parts.push(...describeCapabilities(health.missingCapabilities));
  if (health.error !== undefined) {
    parts.push(`${health.error.code}: ${printable(health.error.message)}`);
  }
  if (health.error?.untrustedMessage !== undefined) {
    // The operator's own terminal: Orca's words are shown, marked as the target's.
    parts.push(`the target's Orca says: ${printable(health.error.untrustedMessage)}`);
  }
  const note = health.pinnedReleaseNote === undefined ? "" : `\n  ${health.pinnedReleaseNote}`;
  return `${health.target}: ${parts.join(", ")}${note}`;
}

/** The capabilities part of a target's line: none when it has them all or was not read. */
function describeCapabilities(report: CapabilityReport | undefined): string[] {
  if (report === undefined || report.length === 0) {
    return [];
  }
  if (report === CAPABILITIES_NOT_REPORTED) {
    return ["capabilities not reported"];
  }
  return [`missing capabilities: ${report.join(", ")}`];
}
