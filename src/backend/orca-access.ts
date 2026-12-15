import { isSelfOperation } from "../catalog/classification-lookup.js";
import type { Env, OperatorEnv } from "../config/env.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import { createCliInvoker } from "./cli/cli-invocation.js";
import { MachineCli } from "./cli/machine/machine-cli.js";
import { CliBackend } from "./cli/routed/cli-backend.js";
import { NativeBackend } from "./native/backend/native-backend.js";
import { defaultOrcaUserDataPath } from "./native/backend/orca-data-path.js";

/**
 * The configuration the shared Orca access is built from. Both the server's `Env` and the
 * operator commands' `OperatorEnv` satisfy it, so both are built from the same settings.
 * `ORCA_MCP_TARGETS` is the server's allow-list; the operator commands read none, and none of
 * them runs a command that opens a second runtime (`SECOND_RUNTIME_ROWS`).
 */
export type OrcaAccessEnv = Pick<
  OperatorEnv,
  | "MCP_TRANSPORT"
  | "ORCA_CLI_PATH"
  | "ORCA_USER_DATA_PATH"
  | "ORCA_MCP_CALL_TIMEOUT_MS"
  | "ORCA_MCP_CLI_CONCURRENCY"
  | "ORCA_MCP_OUTPUT_LIMIT_BYTES"
> &
  Partial<Pick<Env, "ORCA_MCP_TARGETS">>;

/** Everything that reaches Orca, built once per process. */
export interface OrcaAccess {
  /** The machine-scoped path: the pairings saved on this machine. */
  readonly pairings: MachineCli;
  /** `local` (stdio mode only) plus one target per saved pairing. */
  readonly registry: SavedTargetRegistry;
  /** Runs `cli:` operations on targets. Above `policy/`, only the policy gate may call it. */
  readonly backend: CliBackend;
  /**
   * Runs `rpc:` operations on targets, through Orca's own client code. It reads the pairings the
   * CLI saved and never writes them. Above `policy/`, only the policy gate may call it.
   */
  readonly native: NativeBackend;
}

/**
 * Builds the one CLI invoker this process uses, and on it the machine-scoped CLI, the target
 * registry and the routed CLI backend; beside them, the native backend. The server and the operator
 * commands (`pair`, `doctor`) both build theirs here, so they run the same Orca executable with the
 * same Orca data directory, child environment and limits: a pairing added with `pair add` is the
 * one the server sees. The native backend reads the same data directory as the CLI (Orca's own
 * default when `ORCA_USER_DATA_PATH` is unset), with the same call timeout, output limit and
 * concurrency. Nothing runs until something is called.
 *
 * @param env - Validated configuration (`loadEnv` or `loadOperatorEnv`).
 * @returns The machine CLI, the registry and both backends.
 * @throws Error on Windows when neither `ORCA_USER_DATA_PATH` nor `APPDATA` is set.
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
  // Over HTTP the server's machine is a container, never one of the operator's Orcas.
  const includeLocal = env.MCP_TRANSPORT === "stdio";
  const registry = new SavedTargetRegistry({
    includeLocal,
    listEnvironments: () => pairings.listEnvironments(),
  });
  const backend = new CliBackend({
    runner,
    actsOnThisMachine: isSelfOperation,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    served: {
      includesLocal: includeLocal,
      allowedTargets: env.ORCA_MCP_TARGETS,
      inventory: () => registry.inventory(),
    },
  });
  return { pairings, registry, backend, native: createNativeBackend(env) };
}

/**
 * The native backend, reading the Orca data directory the CLI uses and keeping the same limits.
 * Its sockets per target are bounded by `ORCA_MCP_CLI_CONCURRENCY`, as the CLI's processes are.
 */
function createNativeBackend(env: OrcaAccessEnv): NativeBackend {
  return new NativeBackend({
    orcaUserDataPath: env.ORCA_USER_DATA_PATH ?? defaultOrcaUserDataPath(),
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    dialConcurrency: env.ORCA_MCP_CLI_CONCURRENCY,
  });
}
