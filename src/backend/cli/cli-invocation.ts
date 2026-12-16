import { redactValue } from "../../redaction.js";
import { answerTooLargeError, countAnswer, MAX_ANSWER_BYTES } from "../_shared/answer-limits.js";
import { AnswerSlots, AnswerTicket, FREE_ANSWER_BYTES } from "../_shared/answer-slots.js";
import { type AnswerRun, AnswerTurns } from "../_shared/answer-turns.js";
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
  /** The call's answer turns; the invoker opens and closes its own when none is given. */
  readonly run?: AnswerRun;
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
  /** The server's queue of answer steps, shared with the native backend; its own by default. */
  readonly turns?: AnswerTurns;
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
  private readonly turns: AnswerTurns;

  /**
   * @param options - Program, environment, directory, concurrency, process runner, slots and
   *   the queue of answer steps.
   */
  constructor(private readonly options: CliInvokerOptions) {
    this.answerSlots = options.answerSlots ?? new AnswerSlots();
    this.turns = options.turns ?? new AnswerTurns();
  }

  /**
   * {@inheritDoc CliCommandRunner.invoke}
   *
   * The answer's slot, when it took one, is kept by the call's run until the run closes, so the
   * answer stays counted until its last step has run: here when the invoker opened the run, else
   * by whoever opened it.
   */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    const run = invocation.run ?? this.turns.open(invocation.signal);
    run.bind(invocation.context);
    const ticket = new AnswerTicket(this.answerSlots, invocation.queueKey);
    run.keep(() => ticket.finish());
    try {
      const output = await this.runQueued(invocation, ticket, run);
      if (ticket.holdsSlot) {
        run.markHeavy();
      }
      return await readAnswer(output, invocation.context, run);
    } finally {
      if (invocation.run === undefined) {
        run.close();
      }
    }
  }

  /** Waits for a slot, then runs the process; the run keeps the slots it took. */
  private async runQueued(
    invocation: CliInvocation,
    ticket: AnswerTicket,
    run: AnswerRun,
  ): Promise<ProcessRunResult> {
    try {
      return await this.runInSlot(invocation, ticket, run);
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
   *
   * The call's run keeps both slots until it closes, not only until the process exits: the next
   * process on the target starts only once an answer already read has run its steps, so answers
   * read and waiting for their turns are at most the target's slots, whatever their size (an
   * answer past 1 MiB also keeps its large-answer ticket). The run frees each slot once, on every
   * way out; a call still waiting for a slot has started no process.
   */
  private async runInSlot(
    invocation: CliInvocation,
    ticket: AnswerTicket,
    run: AnswerRun,
  ): Promise<ProcessRunResult> {
    const { queueKey, signal } = invocation;
    if (invocation.isLongWait === true) {
      run.keep(await this.options.longWaitLimiter.hold(queueKey, signal));
    }
    run.keep(await this.options.limiter.hold(queueKey, signal));
    return await this.spawn(invocation, ticket);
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
async function readAnswer(
  output: ProcessRunResult,
  context: CallContext,
  run: AnswerRun,
): Promise<CliInvocationResult> {
  if (output.outcome !== "exited") {
    throw processFailure(output.outcome, context);
  }
  await run.turn("count-and-parse");
  countAnswer(output.stdout, context);
  const envelope = parseCliEnvelope(output);
  if (envelope.kind === "failure") {
    await run.turn("error-shaping");
    throw mapCliFailure(envelope, context);
  }
  if (envelope.kind === "malformed") {
    const message = `The Orca CLI printed no JSON envelope (exit ${output.exitCode ?? "signal"}).`;
    throw callError(context, "internal", message);
  }
  await run.turn("backend-redaction");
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
  /** The server's queue of answer steps; a queue of its own by default. */
  readonly turns?: AnswerTurns;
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
    ...(configuration.turns === undefined ? {} : { turns: configuration.turns }),
  });
}
