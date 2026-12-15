import { redactValue } from "../../redaction.js";
import { ConcurrencyLimiter, QueueWaitAbortedError } from "../_shared/concurrency-limiter.js";
import { type CallContext, callError } from "../_shared/error-shaping.js";
import type { OrcaBackendError } from "../errors.js";
import { buildChildEnvironment } from "./child-environment.js";
import { neutralWorkingDirectory, resolveCliExecutable } from "./cli-executable.js";
import { parseCliEnvelope } from "./envelope.js";
import { mapCliFailure } from "./error-mapping.js";
import { longWaitSlotsFor } from "./long-waits.js";
import {
  type ProcessOutcome,
  type ProcessRunner,
  type ProcessRunResult,
  runProcess,
} from "./process-runner.js";

/**
 * The most stdout one CLI run may print before it is stopped. It sits well above the largest
 * configurable output limit (16 MiB), so it only guards memory against a runaway process.
 */
export const MAX_CLI_STDOUT_BYTES = 64 * 1024 * 1024;

/** One CLI run, fully rendered. */
export interface CliInvocation {
  /** The call it belongs to, for errors. */
  readonly context: CallContext;
  /** The whole argument list, including `--json` and any routing flag. */
  readonly argv: readonly string[];
  /** The concurrency queue to wait in: the target's name, or a machine-scoped key. */
  readonly queueKey: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  /** Whether the call waits on purpose (see `isLongWait`); it then also takes a long-wait slot. */
  readonly isLongWait?: boolean;
}

/** A successful run. */
export interface CliInvocationResult {
  /** The envelope's `result`, already redacted at the content level. */
  readonly result: unknown;
  /** The answering runtime's id, when Orca named one. */
  readonly runtimeId?: string;
}

/** Runs rendered CLI invocations; the seam both CLI paths depend on. */
export interface CliCommandRunner {
  /**
   * Runs one invocation.
   *
   * @param invocation - The rendered call.
   * @returns The redacted result.
   * @throws OrcaBackendError for every failure.
   */
  invoke(invocation: CliInvocation): Promise<CliInvocationResult>;
}

/** Everything a {@link CliInvoker} needs. */
export interface CliInvokerOptions {
  /** The CLI program (see `resolveCliExecutable`). */
  readonly executable: string;
  /** The child environment (see `buildChildEnvironment`). */
  readonly environment: Readonly<Record<string, string>>;
  /** The directory every run starts in (see `neutralWorkingDirectory`). */
  readonly workingDirectory: string;
  /** Per-target concurrency. */
  readonly limiter: ConcurrencyLimiter;
  /**
   * Per-target slots for long waits, one fewer than `limiter` has (see `longWaitSlotsFor`). A
   * long wait takes one of these before its slot in `limiter`, so waits never hold every slot.
   */
  readonly longWaitLimiter: ConcurrencyLimiter;
  /** Runs one process; {@link runProcess} in production. */
  readonly runProcess: ProcessRunner;
}

/** Messages for runs that never produced an envelope. Never include raw output. */
const PROCESS_FAILURES: Readonly<
  Record<Exclude<ProcessOutcome, "exited">, { code: OrcaBackendError["code"]; message: string }>
> = {
  timed_out: { code: "timeout", message: "The Orca CLI did not finish in time." },
  cancelled: { code: "cancelled", message: "The call to Orca was cancelled." },
  output_overflow: {
    code: "internal",
    message: "The Orca CLI printed more output than this server accepts.",
  },
  spawn_failed: {
    code: "backend_unavailable",
    message: "The Orca CLI could not be started; check ORCA_CLI_PATH.",
  },
};

/**
 * Runs the Orca CLI: waits for a slot, spawns it with the allow-listed environment, parses the
 * envelope, redacts the result and maps every failure to an `OrcaBackendError`.
 */
export class CliInvoker implements CliCommandRunner {
  /**
   * @param options - Program, environment, directory, concurrency and process runner.
   */
  constructor(private readonly options: CliInvokerOptions) {}

  /** {@inheritDoc CliCommandRunner.invoke} */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    const run = await this.runQueued(invocation);
    if (run.outcome !== "exited") {
      const failure = PROCESS_FAILURES[run.outcome];
      throw callError(invocation.context, failure.code, failure.message);
    }
    const envelope = parseCliEnvelope(run);
    if (envelope.kind === "failure") {
      throw mapCliFailure(envelope, invocation.context);
    }
    if (envelope.kind === "malformed") {
      const message = `The Orca CLI printed no JSON envelope (exit ${run.exitCode ?? "signal"}).`;
      throw callError(invocation.context, "internal", message);
    }
    return {
      result: redactValue(envelope.result, "content"),
      ...(envelope.runtimeId === undefined ? {} : { runtimeId: envelope.runtimeId }),
    };
  }

  /** Waits for a slot, then runs the process. */
  private async runQueued(invocation: CliInvocation): Promise<ProcessRunResult> {
    try {
      return await this.runInSlot(invocation);
    } catch (error) {
      if (error instanceof QueueWaitAbortedError) {
        return { outcome: "cancelled", exitCode: null, stdout: "", stderr: "" };
      }
      throw error;
    }
  }

  /**
   * Runs the process in one of the target's slots. A long wait first takes a long-wait slot and
   * only then queues for a slot, so at most `longWaitLimiter`'s count of waits hold slots at once.
   */
  private runInSlot(invocation: CliInvocation): Promise<ProcessRunResult> {
    const { queueKey, signal } = invocation;
    const inSlot = () => this.options.limiter.run(queueKey, () => this.spawn(invocation), signal);
    if (invocation.isLongWait !== true) {
      return inSlot();
    }
    return this.options.longWaitLimiter.run(queueKey, inSlot, signal);
  }

  /** Starts the process with this invoker's program, environment and directory. */
  private spawn(invocation: CliInvocation): Promise<ProcessRunResult> {
    return this.options.runProcess({
      executable: this.options.executable,
      args: invocation.argv,
      environment: this.options.environment,
      workingDirectory: this.options.workingDirectory,
      timeoutMs: invocation.timeoutMs,
      maxStdoutBytes: MAX_CLI_STDOUT_BYTES,
      ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
    });
  }
}

/** The configuration a production {@link CliInvoker} is built from. */
export interface CliInvokerConfiguration {
  /** `ORCA_CLI_PATH`. */
  readonly cliPath?: string;
  /** `ORCA_USER_DATA_PATH`. */
  readonly orcaUserDataPath?: string;
  /** `ORCA_MCP_CLI_CONCURRENCY`. */
  readonly concurrency: number;
  /** The server's environment, `process.env` by default. */
  readonly variables?: Readonly<Record<string, string | undefined>>;
}

/**
 * Builds the production invoker: the real spawner, the allow-listed environment and the neutral
 * working directory.
 *
 * @param configuration - CLI path, Orca data directory and concurrency from `loadEnv`.
 * @returns The invoker.
 */
export function createCliInvoker(configuration: CliInvokerConfiguration): CliInvoker {
  return new CliInvoker({
    executable: resolveCliExecutable(configuration.cliPath),
    environment: buildChildEnvironment({
      variables: configuration.variables ?? process.env,
      ...(configuration.orcaUserDataPath === undefined
        ? {}
        : { orcaUserDataPath: configuration.orcaUserDataPath }),
    }),
    workingDirectory: neutralWorkingDirectory(),
    limiter: new ConcurrencyLimiter(configuration.concurrency),
    longWaitLimiter: new ConcurrencyLimiter(longWaitSlotsFor(configuration.concurrency)),
    runProcess,
  });
}
