/**
 * `orca://doctor`: the health of this installation, for the client that reads it.
 *
 * It holds the Orca CLI's release against the pinned one and its own command list against the
 * pinned catalog (the same checks the operator `doctor` command prints), the state of the data
 * directory, each target this client may name with its
 * reachability and the failure in fixed words, and the server's version, transport and tiers.
 * It never holds a path, an address, a secret or Orca's own messages: failures are worded from
 * their codes alone. Target checks pass the policy gate as this resource, with the reader's own
 * identity, so a client sees only the targets its allow-list permits.
 */

import { fanOutTargetsFor } from "../../config/cli-processes.js";
import { inspectDataLayout } from "../../config/data-layout.js";
import type { Env } from "../../config/env.js";
import { loadOrcaPin } from "../../config/orca-pin.js";
import type { Target } from "../../fleet/target.js";
import {
  type CliVersionReader,
  checkOrcaCli,
  describeListingFailure,
  orcaCliVersionReader,
} from "../../policy/access/doctor-checks.js";
import {
  type InstalledCatalogReader,
  installedCatalogReader,
} from "../../policy/access/installed-cli/installed-catalog.js";
import { checkInstalledCli } from "../../policy/access/installed-cli/installed-words.js";
import { checkTargetHealth } from "../../policy/access/operations/target-health.js";
import { listVisibleTargets } from "../../policy/access/target-resolution.js";
import { SERVER_VERSION } from "../../version.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";
import type { ResourceRegistration } from "../_shared/resource-context.js";
import { type DoctorTargetItem, describeDataDirectory, toDoctorTargets } from "./doctor-report.js";

/** The resource's URI. */
export const ORCA_DOCTOR_RESOURCE_URI = "orca://doctor";
/** The most targets one read checks; the rest are counted. */
export const MAX_DOCTOR_TARGETS = 100;

/** Chooses how the CLI's version is read; tests pass a fake that starts no process. */
export type CliVersionReaderFactory = (env: Env) => CliVersionReader;

/** Chooses how the CLI's own command list is read; tests pass a fake that starts no process. */
export type InstalledCliReaderFactory = (env: Env) => InstalledCatalogReader;

/** How the resource reads the Orca CLI. */
interface CliReaders {
  readonly versionFor: CliVersionReaderFactory;
  readonly installedFor: InstalledCliReaderFactory;
}

/** The targets part: the checked targets, or why they could not be listed. */
type TargetsPart =
  | { readonly listed: true; readonly items: readonly DoctorTargetItem[]; readonly beyond: number }
  | { readonly listed: false; readonly code: string; readonly words: string };

const DESCRIPTION = [
  "The health of this better-orca-mcp installation:",
  "the Orca CLI's release against the release this server was built for,",
  "its own command list against this server's catalog (a list it could not read is a warning),",
  "the state of the server's data directory,",
  "each target this client may name with its reachability and, when it fails, why in words,",
  "and the server's version, transport and tiers.",
  "Read it first when tools fail in ways their errors do not explain.",
].join(" ");

/**
 * Builds the resource.
 *
 * @param versionFor - How to read the CLI's version; the process-wide probe of `ORCA_CLI_PATH`
 *   by default, which starts the CLI at most once per cache period.
 * @param installedFor - How to read the CLI's own command list; the process-wide reader of
 *   `ORCA_CLI_PATH` by default, which runs `agent-context` rarely.
 * @returns The registration.
 */
export function createOrcaDoctorResource(
  versionFor: CliVersionReaderFactory = (env) => orcaCliVersionReader(env.ORCA_CLI_PATH),
  installedFor: InstalledCliReaderFactory = (env) => installedCatalogReader(env.ORCA_CLI_PATH),
): ResourceRegistration {
  return defineResource({
    name: "orca-doctor",
    uri: ORCA_DOCTOR_RESOURCE_URI,
    title: "Orca doctor",
    description: DESCRIPTION,
    read: (read) => readDoctor(read, { versionFor, installedFor }),
  });
}

/** `orca://doctor`, reading the configured CLI's version. */
export const ORCA_DOCTOR_RESOURCE = createOrcaDoctorResource();

/** Runs every check at once and fits the report to the output limit. */
async function readDoctor(
  { dependencies, caller }: ResourceRead,
  readers: CliReaders,
): Promise<Record<string, unknown>> {
  const { env } = dependencies;
  const pinnedVersion = loadOrcaPin().version;
  const [reading, installed, layout, targets] = await Promise.all([
    readers.versionFor(env)(),
    readers.installedFor(env)(),
    env.ORCA_MCP_DATA_DIR === undefined ? undefined : inspectDataLayout(env.ORCA_MCP_DATA_DIR),
    checkTargets({ dependencies, caller }, pinnedVersion),
  ]);
  const head = {
    server: {
      version: SERVER_VERSION,
      transport: dependencies.mode,
      serverTier: env.ORCA_MCP_TIER,
      callerTier: dependencies.auth.tier,
    },
    orcaCli: checkOrcaCli(reading, pinnedVersion),
    installedCli: checkInstalledCli(installed),
    dataDirectory: describeDataDirectory(layout),
  };
  return fitTargets(head, targets, env.ORCA_MCP_OUTPUT_LIMIT_BYTES);
}

/** The caller's targets, the first {@link MAX_DOCTOR_TARGETS} checked through the gate. */
async function checkTargets(read: ResourceRead, pinnedVersion: string): Promise<TargetsPart> {
  let targets: readonly Target[];
  try {
    targets = await listVisibleTargets(read.dependencies.targets);
  } catch (error) {
    return { listed: false, ...describeListingFailure(error) };
  }
  const checked = targets.slice(0, MAX_DOCTOR_TARGETS);
  const timeoutMs = read.dependencies.env.ORCA_MCP_TARGET_TIMEOUT_MS;
  const checks = await checkTargetHealth(read.caller, {
    targets: checked,
    timeoutMs,
    pinnedVersion,
    concurrency: fanOutTargetsFor(read.dependencies.env.ORCA_MCP_CLI_PROCESSES, 1),
  });
  const items = toDoctorTargets(checked, checks);
  return { listed: true, items, beyond: targets.length - checked.length };
}

/** The whole report, with as many targets as fit and the rest counted. */
function fitTargets(
  head: Record<string, unknown>,
  targets: TargetsPart,
  limitBytes: number,
): Record<string, unknown> {
  if (!targets.listed) {
    return {
      ...head,
      targets: [],
      targetsUnavailable: { code: targets.code, words: targets.words },
    };
  }
  return fitItems({
    items: targets.items,
    limitBytes,
    render: (items, omittedCount) => {
      const omitted = omittedCount + targets.beyond;
      return { ...head, targets: items, ...(omitted === 0 ? {} : { omittedCount: omitted }) };
    },
  });
}
