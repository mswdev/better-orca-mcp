import { createOrcaAccess } from "../backend/orca-access.js";
import { fanOutTargetsFor } from "../config/cli-processes.js";
import { resolveDataLayout } from "../config/data-layout.js";
import type { OperatorEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { orcaCliVersionReader } from "../policy/access/doctor-checks.js";
import { installedCatalogReader } from "../policy/access/installed-cli/installed-catalog.js";
import { openExistingOAuthStore } from "./oauth-commands.js";
import type { OperatorDependencies, TextSink } from "./operator-context.js";
import type { PairingCodeSource } from "./pairing-code-input.js";

/** Overrides for tests; the entry point passes none. */
export interface OperatorWiring {
  /** The process's streams; the real ones by default. */
  readonly streams?: { stdout: TextSink; stderr: TextSink; stdin: PairingCodeSource };
}

/**
 * Builds the real dependencies of the operator commands from the same Orca access the server
 * builds (`createOrcaAccess`): one CLI invoker shared by the machine-scoped path (pairings,
 * registry) and the routed CLI backend (`doctor`'s status calls), plus the bundled pin's Orca
 * version and the process-wide readers of the CLI's own version and command list. Nothing runs
 * until a command does.
 *
 * @param env - Validated configuration from `loadOperatorEnv`.
 * @param wiring - Optional streams; the process's own by default.
 * @returns The dependencies for `runOperatorCommand`.
 * @example
 * if (isOperatorCommand(argv)) {
 *   process.exitCode = await runOperatorCommand(argv, createOperatorDependencies(loadOperatorEnv()));
 * }
 */
export function createOperatorDependencies(
  env: OperatorEnv,
  wiring: OperatorWiring = {},
): OperatorDependencies {
  const { pairings, registry, backend } = createOrcaAccess(env);
  return {
    ...(wiring.streams ?? processStreams()),
    pairings,
    registry,
    backend,
    pinnedOrcaVersion: loadOrcaPin().version,
    targetTimeoutMs: env.ORCA_MCP_TARGET_TIMEOUT_MS,
    doctorConcurrency: fanOutTargetsFor(env.ORCA_MCP_CLI_PROCESSES, 1),
    readCliVersion: orcaCliVersionReader(env.ORCA_CLI_PATH),
    readInstalledCli: installedCatalogReader(env.ORCA_CLI_PATH),
    oauth: { open: () => openExistingOAuthStore(oauthDatabasePath(env)) },
  };
}

/** The OAuth database file under `ORCA_MCP_DATA_DIR`, when one is configured. */
function oauthDatabasePath(env: OperatorEnv): string | undefined {
  const dataDirectory = env.ORCA_MCP_DATA_DIR;
  return dataDirectory === undefined ? undefined : resolveDataLayout(dataDirectory).oauthDatabase;
}

/** This process's own standard streams. */
function processStreams(): { stdout: TextSink; stderr: TextSink; stdin: PairingCodeSource } {
  return { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin };
}
