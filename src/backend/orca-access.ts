import { isSelfOperation } from "../catalog/classification-lookup.js";
import type { Env, OperatorEnv } from "../config/env.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import { AnswerBudget } from "./_shared/answer-budget.js";
import { AnswerSlots } from "./_shared/answer-slots.js";
import { AnswerTurns } from "./_shared/answer-turns.js";
import { type CliInvoker, createCliInvoker } from "./cli/cli-invocation.js";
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
  | "ORCA_MCP_CLI_PROCESSES"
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
  /**
   * The server's one queue of answer steps, shared by both backends and handed to the policy gate,
   * whose callers take turns for the gate's own steps with it.
   */
  readonly turns: AnswerTurns;
  /**
   * The server's one budget for answer text, shared by both backends and handed to the policy
   * gate, which charges the pages of long answers it keeps to it.
   */
  readonly answerBudget: AnswerBudget;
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
  // One budget for answer text, one set of slots for large answers and one queue of answer steps,
  // shared by both backends, so the limits on what answers hold in memory, and on
  // how long reading them holds the event loop, are the server's, not each backend's.
  const shared: SharedAnswerLimits = {
    answerBudget: new AnswerBudget(),
    answerSlots: new AnswerSlots(),
    turns: new AnswerTurns(),
  };
  const runner = createRunner(env, shared);
  const pairings = new MachineCli(runner, env.ORCA_MCP_CALL_TIMEOUT_MS);
  // Over HTTP the server's machine is a container, never one of the operator's Orcas.
  const includeLocal = env.MCP_TRANSPORT === "stdio";
  const registry = new SavedTargetRegistry({
    includeLocal,
    listEnvironments: () => pairings.listEnvironments(),
  });
  const backend = createCliBackend(env, { runner, registry, includeLocal, shared });
  const native = createNativeBackend(env, shared);
  return {
    pairings,
    registry,
    backend,
    native,
    turns: shared.turns,
    answerBudget: shared.answerBudget,
  };
}

/** The CLI invoker both the machine CLI and the CLI backend run through. */
function createRunner(env: OrcaAccessEnv, shared: SharedAnswerLimits): CliInvoker {
  return createCliInvoker({
    answerBudget: shared.answerBudget,
    answerSlots: shared.answerSlots,
    turns: shared.turns,
    concurrency: env.ORCA_MCP_CLI_CONCURRENCY,
    processes: env.ORCA_MCP_CLI_PROCESSES,
    ...(env.ORCA_CLI_PATH === undefined ? {} : { cliPath: env.ORCA_CLI_PATH }),
    ...(env.ORCA_USER_DATA_PATH === undefined ? {} : { orcaUserDataPath: env.ORCA_USER_DATA_PATH }),
  });
}

/** What both backends share. */
interface SharedAnswerLimits {
  readonly answerBudget: AnswerBudget;
  readonly answerSlots: AnswerSlots;
  readonly turns: AnswerTurns;
}

/** What the CLI backend is built from, besides the environment. */
interface CliBackendParts {
  readonly runner: CliInvoker;
  readonly registry: SavedTargetRegistry;
  readonly includeLocal: boolean;
  readonly shared: SharedAnswerLimits;
}

/** The CLI backend, serving the targets the registry lists and the environment allows. */
function createCliBackend(env: OrcaAccessEnv, parts: CliBackendParts): CliBackend {
  return new CliBackend({
    runner: parts.runner,
    turns: parts.shared.turns,
    actsOnThisMachine: isSelfOperation,
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    served: {
      includesLocal: parts.includeLocal,
      allowedTargets: env.ORCA_MCP_TARGETS,
      inventory: () => parts.registry.inventory(),
    },
  });
}

/**
 * The native backend, reading the Orca data directory the CLI uses and keeping the same limits.
 * Its sockets per target are bounded by `ORCA_MCP_CLI_CONCURRENCY`, as the CLI's processes are.
 */
function createNativeBackend(env: OrcaAccessEnv, shared: SharedAnswerLimits): NativeBackend {
  return new NativeBackend({
    ...shared,
    orcaUserDataPath: env.ORCA_USER_DATA_PATH ?? defaultOrcaUserDataPath(),
    defaults: {
      timeoutMs: env.ORCA_MCP_CALL_TIMEOUT_MS,
      outputLimitBytes: env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    },
    dialConcurrency: env.ORCA_MCP_CLI_CONCURRENCY,
  });
}
