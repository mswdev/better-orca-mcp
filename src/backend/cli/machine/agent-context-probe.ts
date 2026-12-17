/**
 * The installed Orca CLI's own command list, from `<cli> agent-context --json`, for display beside
 * the pinned catalog in `orca_search`, `orca_describe` and the doctor reports.
 *
 * This is NOT an Orca operation, and it does NOT pass the policy gate: it reaches no Orca runtime
 * and names no target. At the pinned commit the command is "a pure local read of the command
 * registry" (`src/cli/specs/introspection.ts`): it ignores every runtime selection
 * (`ignoresRemoteSelection` in `src/cli/dispatch/remote-selection-scope.ts`), and its handler
 * prints the schema from the CLI's own specs without ever reading the runtime client the
 * dispatcher builds lazily (`src/cli/discovery/agent-context-handlers.ts`, `runCliMain` in
 * `src/cli/cli-main.ts:199-213`). It is safe outside the gate because:
 * - the command line is fixed, the CLI and `agent-context --json` and nothing else, and no caller
 *   input of any kind reaches it;
 * - it runs with the scrubbed environment and the neutral working directory every CLI process of
 *   the backend gets (`buildChildEnvironment`, `neutralWorkingDirectory`), in one of the server's
 *   process slots like any other run (`runProcess`);
 * - it has a timeout, with the process stopped when it is spent ({@link AGENT_CONTEXT_TIMEOUT_MS}),
 *   and bounded output ({@link MAX_AGENT_CONTEXT_OUTPUT_BYTES});
 * - only the fields the comparison reads are kept (`parseAgentContext`), and the raw output is
 *   never returned, shown or logged;
 * - nothing it prints reaches the policy gate: what it lists is shown, never decided on.
 *
 * Every reading starts a process: the caller keeps the result (`policy/access/installed-cli/`).
 */
import {
  type AgentContextReading,
  type InstalledListProblem,
  parseAgentContext,
} from "../../../catalog/installed/agent-context.js";
import { buildChildEnvironment } from "../child-environment.js";
import { neutralWorkingDirectory, resolveCliExecutable } from "../cli-executable.js";
import {
  type ProcessOutcome,
  type ProcessRunner,
  type ProcessRunResult,
  runProcess,
} from "../process-runner.js";

/** How long `agent-context` may take before it is stopped. */
export const AGENT_CONTEXT_TIMEOUT_MS = 10_000;
/** The most output read: about nine times the 454 KB the pinned release prints. */
export const MAX_AGENT_CONTEXT_OUTPUT_BYTES = 4 * 1024 * 1024;

/** The only arguments the probe ever passes. */
const AGENT_CONTEXT_ARGUMENTS: readonly string[] = ["agent-context", "--json"];

/** The problem each way a run can end without a clean exit. */
const PROBLEM_BY_OUTCOME: Readonly<
  Record<Exclude<ProcessOutcome, "exited">, InstalledListProblem>
> = {
  spawn_failed: "no_cli",
  not_started: "not_started",
  // Nothing aborts this run; if something ever did, nothing ran or it was stopped.
  withdrawn: "not_started",
  cancelled: "failed",
  timed_out: "timed_out",
  output_overflow: "too_large",
};

/** How a probe runs the CLI; injected so tests count the processes it starts. */
export interface AgentContextProbeOptions {
  /** The CLI to run (`resolveCliExecutable`). */
  readonly executable: string;
  /** The whole environment of the process (`buildChildEnvironment`). */
  readonly environment: Readonly<Record<string, string>>;
  /** Where the process starts (`neutralWorkingDirectory`). */
  readonly workingDirectory: string;
  /** Starts the process. */
  readonly runProcess: ProcessRunner;
}

/** Reads one CLI's command list. */
export class AgentContextProbe {
  /**
   * @param options - The CLI, its environment and directory, and the process runner.
   */
  constructor(private readonly options: AgentContextProbeOptions) {}

  /**
   * Runs `<cli> agent-context --json` once and reads what it printed.
   *
   * @returns The list, or the problem that kept it from being read. Never rejects.
   */
  async read(): Promise<AgentContextReading> {
    const result = await this.runOnce();
    return result === undefined ? failed("failed") : readingFrom(result);
  }

  /** Runs the command once, in one of the server's process slots like any other run. */
  private async runOnce(): Promise<ProcessRunResult | undefined> {
    try {
      return await this.options.runProcess({
        executable: this.options.executable,
        args: AGENT_CONTEXT_ARGUMENTS,
        environment: this.options.environment,
        workingDirectory: this.options.workingDirectory,
        timeoutMs: AGENT_CONTEXT_TIMEOUT_MS,
        maxStdoutBytes: MAX_AGENT_CONTEXT_OUTPUT_BYTES,
      });
    } catch {
      // The runner promises not to throw; if one ever does, the list is simply not read.
      return undefined;
    }
  }
}

/** A reading that failed. */
function failed(problem: InstalledListProblem): AgentContextReading {
  return { status: "failed", problem };
}

/** The reading a finished run gives: a list only for a clean exit printing schema version 1. */
function readingFrom(result: ProcessRunResult): AgentContextReading {
  if (result.outcome !== "exited") {
    return failed(PROBLEM_BY_OUTCOME[result.outcome]);
  }
  if (result.exitCode !== 0) {
    return failed("failed");
  }
  const parsed = parseJson(result.stdout);
  if (parsed === undefined) {
    return failed("not_json");
  }
  const context = parseAgentContext(parsed.value);
  return context === undefined ? failed("wrong_schema") : { status: "read", context };
}

/** The JSON value of a text, or `undefined` when it is not JSON. */
function parseJson(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

/** One probe per CLI executable, for the whole process. */
const sharedProbes = new Map<string, AgentContextProbe>();

/**
 * The process-wide probe for a CLI.
 *
 * @param cliPath - `ORCA_CLI_PATH`, or `undefined` for `orca` (`orca-ide` on Linux) on `PATH`.
 * @returns The probe for that CLI.
 */
export function sharedAgentContextProbe(cliPath: string | undefined): AgentContextProbe {
  const executable = resolveCliExecutable(cliPath);
  const existing = sharedProbes.get(executable);
  if (existing !== undefined) {
    return existing;
  }
  const probe = new AgentContextProbe({
    executable,
    // `agent-context` reads no Orca data directory, so none is passed, as for `--version`.
    environment: buildChildEnvironment({ variables: process.env }),
    workingDirectory: neutralWorkingDirectory(),
    runProcess,
  });
  sharedProbes.set(executable, probe);
  return probe;
}
