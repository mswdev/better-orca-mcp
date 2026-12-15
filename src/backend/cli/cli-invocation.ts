import { redactValue } from "../../redaction.js";
import { answerTooLargeError, countAnswer, MAX_ANSWER_BYTES } from "../_shared/answer-limits.js";
import { AnswerSlots, AnswerTicket, FREE_ANSWER_BYTES } from "../_shared/answer-slots.js";
import { ConcurrencyLimiter, QueueWaitAbortedError } from "../_shared/concurrency-limiter.js";
import { type CallContext, callError } from "../_shared/error-shaping.js";
import { withoutDroppedResultKeys } from "../_shared/result-shaping.js";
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
 * The most stdout one CLI run may print before it is stopped and its answer refused: the most one
 * answer may be (`MAX_ANSWER_BYTES`).
 */
export const MAX_CLI_STDOUT_BYTES = MAX_ANSWER_BYTES;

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
  /**
   * The envelope's `result`, without the keys `withoutDroppedResultKeys` drops for the operation,
   * redacted at the content level.
   */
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
  /** The server's slots for large answers, shared with the native backend; its own by default. */
  readonly answerSlots?: AnswerSlots;
}

/** Runs that never produced an envelope, other than output too long to read. */
type ProcessFailureOutcome = Exclude<ProcessOutcome, "exited" | "output_overflow">;

/** Messages for runs that never produced an envelope. Never include raw output. */
const PROCESS_FAILURES: Readonly<
  Record<ProcessFailureOutcome, { code: OrcaBackendError["code"]; message: string }>
> = {
  timed_out: { code: "timeout", message: "The Orca CLI did not finish in time." },
  cancelled: { code: "cancelled", message: "The call to Orca was cancelled." },
  spawn_failed: {
    code: "backend_unavailable",
    message: "The Orca CLI could not be started; check ORCA_CLI_PATH.",
  },
};

/**
 * Runs the Orca CLI: waits for a slot, spawns it with the allow-listed environment, parses the
 * envelope, drops the result's keys no client may see, redacts the result and maps every failure
 * to an `OrcaBackendError`.
 *
 * An answer is bounded before it is parsed. Output past {@link FREE_ANSWER_BYTES} is read only
 * while the run holds one of the server's slots for large answers (`AnswerSlots`), kept until the
 * answer is parsed and redacted; output past {@link MAX_CLI_STDOUT_BYTES} stops the run; and an
 * answer with more structural tokens or line breaks, or deeper nesting, than `ANSWER_TEXT_LIMITS`
 * allows is refused without being parsed (`countAnswer`). Each refusal is `answerTooLargeError`:
 * the call ran, and its answer was not read.
 */
export class CliInvoker implements CliCommandRunner {
  private readonly answerSlots: AnswerSlots;

  /**
   * @param options - Program, environment, directory, concurrency, process runner and slots.
   */
  constructor(private readonly options: CliInvokerOptions) {
    this.answerSlots = options.answerSlots ?? new AnswerSlots();
  }

  /** {@inheritDoc CliCommandRunner.invoke} */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    const ticket = new AnswerTicket(this.answerSlots, invocation.queueKey);
    try {
      const run = await this.runQueued(invocation, ticket);
      return readAnswer(run, invocation.context);
    } finally {
      ticket.finish();
    }
  }

  /** Waits for a slot, then runs the process. */
  private async runQueued(
    invocation: CliInvocation,
    ticket: AnswerTicket,
  ): Promise<ProcessRunResult> {
    try {
      return await this.runInSlot(invocation, ticket);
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
  private runInSlot(invocation: CliInvocation, ticket: AnswerTicket): Promise<ProcessRunResult> {
    const { queueKey, signal } = invocation;
    const spawn = () => this.spawn(invocation, ticket);
    const inSlot = () => this.options.limiter.run(queueKey, spawn, signal);
    if (invocation.isLongWait !== true) {
      return inSlot();
    }
    return this.options.longWaitLimiter.run(queueKey, inSlot, signal);
  }

  /**
   * Starts the process with this invoker's program, environment and directory. Its output past
   * {@link FREE_ANSWER_BYTES} waits for the ticket's slot.
   */
  private spawn(invocation: CliInvocation, ticket: AnswerTicket): Promise<ProcessRunResult> {
    return this.options.runProcess({
      executable: this.options.executable,
      args: invocation.argv,
      environment: this.options.environment,
      workingDirectory: this.options.workingDirectory,
      timeoutMs: invocation.timeoutMs,
      maxStdoutBytes: MAX_CLI_STDOUT_BYTES,
      largeOutput: { freeBytes: FREE_ANSWER_BYTES, admit: () => ticket.admit() },
      ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
    });
  }
}

/**
 * Reads a finished run's answer: refuses one too large to read, then parses the envelope, drops
 * the result's keys no client may see (`withoutDroppedResultKeys`) and redacts the result.
 *
 * @throws OrcaBackendError for a run that failed, an answer too large, Orca's own failure, or
 *   output that is no envelope.
 */
function readAnswer(run: ProcessRunResult, context: CallContext): CliInvocationResult {
  if (run.outcome !== "exited") {
    throw processFailure(run.outcome, context);
  }
  countAnswer(run.stdout, context);
  const envelope = parseCliEnvelope(run);
  if (envelope.kind === "failure") {
    throw mapCliFailure(envelope, context);
  }
  if (envelope.kind === "malformed") {
    const message = `The Orca CLI printed no JSON envelope (exit ${run.exitCode ?? "signal"}).`;
    throw callError(context, "internal", message);
  }
  return {
    result: redactValue(withoutDroppedResultKeys(envelope.result, context.operation), "content"),
    ...(envelope.runtimeId === undefined ? {} : { runtimeId: envelope.runtimeId }),
  };
}

/** The error for a run that ended without an envelope to read. */
function processFailure(
  outcome: Exclude<ProcessOutcome, "exited">,
  context: CallContext,
): OrcaBackendError {
  if (outcome === "output_overflow") {
    return answerTooLargeError(context);
  }
  const failure = PROCESS_FAILURES[outcome];
  return callError(context, failure.code, failure.message);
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
  /** The server's slots for large answers; a set of its own by default. */
  readonly answerSlots?: AnswerSlots;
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
    ...(configuration.answerSlots === undefined ? {} : { answerSlots: configuration.answerSlots }),
  });
}
