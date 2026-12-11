import { isSelfOperation } from "../catalog/classification-lookup.js";
import type { OperatorEnv } from "../config/env.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import { createCliInvoker } from "./cli/cli-invocation.js";
import { MachineCli } from "./cli/machine/machine-cli.js";
import { CliBackend } from "./cli/routed/cli-backend.js";

/**
 * The configuration the shared Orca access is built from. Both the server's `Env` and the
 * operator commands' `OperatorEnv` satisfy it, so both are built from the same settings.
 */
export type OrcaAccessEnv = Pick<
  OperatorEnv,
  | "MCP_TRANSPORT"
  | "ORCA_CLI_PATH"
  | "ORCA_USER_DATA_PATH"
  | "ORCA_MCP_CALL_TIMEOUT_MS"
  | "ORCA_MCP_CLI_CONCURRENCY"
  | "ORCA_MCP_OUTPUT_LIMIT_BYTES"
>;

/** Everything that reaches Orca, built once per process. */
export interface OrcaAccess {
  /** The machine-scoped path: the pairings saved on this machine. */
  readonly pairings: MachineCli;
  /** `local` (stdio mode only) plus one target per saved pairing. */
  readonly registry: SavedTargetRegistry;
  /** Runs `cli:` operations on targets. Above `policy/`, only the policy gate may call it. */
  readonly backend: CliBackend;
}

/**
 * Builds the one CLI invoker this process uses, and on it the machine-scoped CLI, the target
 * registry and the routed CLI backend. The server and the operator commands (`pair`, `doctor`)
 * both build theirs here, so they run the same Orca executable with the same Orca data directory,
 * child environment and limits: a pairing added with `pair add` is the one the server sees.
 * Nothing runs until something is called.
 *
 * @param env - Validated configuration (`loadEnv` or `loadOperatorEnv`).
 * @returns The machine CLI, the registry and the backend, sharing one invoker.
 * @example
 * const access = createOrcaAccess(loadOperatorEnv());
 * const targets = await access.registry.list();
 */
export function createOrcaAccess(env: OrcaAccessEnv): OrcaAccess {
  const runner = createCliInvoker({
    concurrency: env.ORCA_MCP_CLI_CONCURRENCY,
    ...(env.ORCA_CLI_PATH === undefined ? {} : { cliPath: env.ORCA_CLI_PATH }),
    ...(env.ORCA_USER_DATA_PATH === undefined ? {} : { orcaUserDataPath: env.ORCA_USER_DATA_PATH }),
  });
  const pairings = new MachineCli(runner, env.ORCA_MCP_CALL_TIMEOUT_MS);
  const registry = new SavedTargetRegistry({
    // Over HTTP the server's machine is a container, never one of the operator's Orcas.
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
  return { pairings, registry, backend };
}
