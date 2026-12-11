import { createCliInvoker } from "../backend/cli/cli-invocation.js";
import { MachineCli } from "../backend/cli/machine/machine-cli.js";
import { CliBackend } from "../backend/cli/routed/cli-backend.js";
import { isSelfOperation } from "../catalog/classification-lookup.js";
import type { OperatorEnv } from "../config/env.js";
import { loadOrcaPin } from "../config/orca-pin.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import type { OperatorDependencies, TextSink } from "./operator-context.js";
import type { PairingCodeSource } from "./pairing-code-input.js";

/** Overrides for tests; the entry point passes none. */
export interface OperatorWiring {
  /** The process's streams; the real ones by default. */
  readonly streams?: { stdout: TextSink; stderr: TextSink; stdin: PairingCodeSource };
}

/**
 * Builds the real dependencies of the operator commands: one CLI invoker shared by the
 * machine-scoped path (pairings, registry) and the routed CLI backend (`doctor`'s status calls),
 * the catalog's `self` predicate and the bundled pin's Orca version. Nothing runs until a
 * command does.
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
  const runner = createCliInvoker({
    concurrency: env.ORCA_MCP_CLI_CONCURRENCY,
    ...(env.ORCA_CLI_PATH === undefined ? {} : { cliPath: env.ORCA_CLI_PATH }),
    ...(env.ORCA_USER_DATA_PATH === undefined ? {} : { orcaUserDataPath: env.ORCA_USER_DATA_PATH }),
  });
  const pairings = new MachineCli(runner, env.ORCA_MCP_CALL_TIMEOUT_MS);
  const registry = new SavedTargetRegistry({
    includeLocal: env.MCP_TRANSPORT === "stdio",
    listEnvironments: () => pairings.listEnvironments(),
  });
  const backend = new CliBackend({
    runner,
    actsOnThisMachine: isSelfOperation,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
  });
  return {
    ...(wiring.streams ?? processStreams()),
    pairings,
    registry,
    backend,
    pinnedOrcaVersion: loadOrcaPin().version,
    targetTimeoutMs: env.ORCA_MCP_TARGET_TIMEOUT_MS,
  };
}

/** This process's own standard streams. */
function processStreams(): { stdout: TextSink; stderr: TextSink; stdin: PairingCodeSource } {
  return { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin };
}
