import type { BackendResult } from "../backend/backend.js";
import { describeBackendFailure } from "../backend/failure-description.js";
import { type FanOutResult, fanOut } from "../fleet/fan-out.js";
import type { Target } from "../fleet/target.js";
import type { TargetHealth } from "../fleet/target-health.js";
import { healthFromFailure, healthFromStatus, isHealthy } from "../fleet/target-health-check.js";
import { checkOrcaCli, type OrcaCliCheck } from "../policy/access/doctor-checks.js";
import { parseOperatorOptions } from "./operator-arguments.js";
import { EXIT_FAILURE, EXIT_SUCCESS, type OperatorDependencies } from "./operator-context.js";
import { printable } from "./terminal-text.js";

/** `status` lists every runtime capability; allow it more room than a tool result gets. */
export const DOCTOR_STATUS_OUTPUT_LIMIT_BYTES = 1024 * 1024;

const STATUS_OPERATION = { surface: "cli", name: "status" } as const;

/**
 * `doctor [--json]`: reports the Orca CLI's version against the pinned release, then checks every
 * target with `orca status` at once: whether it is reachable, accepts this server's pairing,
 * speaks a compatible protocol, and runs a newer Orca than the catalog. Human-readable by default.
 *
 * @param args - Arguments after `doctor`.
 * @param dependencies - Standard output, the registry, the backend, the CLI version reader and
 *   the pinned version.
 * @returns Failure when any target is unhealthy, else success (also when there are no targets).
 * @throws OperatorUsageError for a bad command line; OrcaBackendError when listing targets fails.
 */
export async function doctor(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const { json } = parseOperatorOptions(args, ["json"]);
  const orcaCli = checkOrcaCli(await dependencies.readCliVersion(), dependencies.pinnedOrcaVersion);
  const inventory = await dependencies.registry.inventory();
  const results = await fanOut(
    inventory.targets,
    (target, signal) => checkStatus(target, signal, dependencies),
    { timeoutMs: dependencies.targetTimeoutMs, describeError: describeBackendFailure },
  );
  const reports = results.map((result) => toHealth(result, dependencies.pinnedOrcaVersion));
  dependencies.stdout.write(
    json
      ? `${JSON.stringify({ orcaCli, targets: reports }, null, 2)}\n`
      : describe(orcaCli, reports),
  );
  return reports.every(isHealthy) ? EXIT_SUCCESS : EXIT_FAILURE;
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

/** The human-readable report: the CLI's line, then one line per target. */
function describe(orcaCli: OrcaCliCheck, reports: readonly TargetHealth[]): string {
  const cliLine = `${orcaCli.words}\n`;
  if (reports.length === 0) {
    return `${cliLine}No targets.\n`;
  }
  return `${cliLine}${reports.map(describeOne).join("\n")}\n`;
}

/** One target's line, such as `harness: healthy, Orca 1.4.302`; text from the target is escaped. */
function describeOne(health: TargetHealth): string {
  const parts = [isHealthy(health) ? "healthy" : "unhealthy"];
  if (health.orcaVersion !== undefined) {
    parts.push(`Orca ${printable(health.orcaVersion)}`);
  }
  if (health.catalogOlderThanRuntime === true) {
    parts.push("newer than this server's catalog");
  }
  if (health.error !== undefined) {
    parts.push(`${health.error.code}: ${printable(health.error.message)}`);
  }
  if (health.error?.untrustedMessage !== undefined) {
    // The operator's own terminal: Orca's words are shown, marked as the target's.
    parts.push(`the target's Orca says: ${printable(health.error.untrustedMessage)}`);
  }
  return `${health.target}: ${parts.join(", ")}`;
}
