import { redactValue } from "../../redaction.js";
import { type AnswerAccount, AnswerBudget } from "../_shared/answer-budget.js";
import {
  answerMemoryFullError,
  answerTooLargeError,
  countAnswer,
  MAX_ANSWER_BYTES,
} from "../_shared/answer-limits.js";
import { AnswerSlots, AnswerTicket, FREE_ANSWER_BYTES } from "../_shared/answer-slots.js";
import { type AnswerRun, AnswerTurns } from "../_shared/answer-turns.js";
import {
  ConcurrencyLimiter,
  type ProcessKind,
  QueueWaitAbortedError,
  QueueWaitTimedOutError,
} from "../_shared/concurrency-limiter.js";
import { type CallContext, callError, neverStartedError } from "../_shared/error-shaping.js";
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
  type ProcessRunRequest,
  type ProcessRunResult,
  runProcess,
  SERVER_PROCESS_SLOTS,
  startFloorFor,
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
  /**
   * The call's whole time, from the moment it is invoked: waiting for its target's slot and for
   * one of the server's process slots, then the process, which gets what is left, and starts only
   * with at least the floor left (`startFloorFor`). A long wait's waiting is bounded by it too, but
   * its process then gets all of it, since Orca ends the wait by its own timeout.
   */
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  /** Whether the call waits on purpose (see `isLongWait`); it then also takes a long-wait slot. */
  readonly isLongWait?: boolean;
  /**
   * For a long wait, the most it may spend in line for its slots (the ordinary call timeout), when
   * that is shorter than its whole time: past it the call ends as `timeout` and did not run. Once
   * started its process gets its whole time, so it ends at most this much later than it would
   * have without waiting.
   */
  readonly lineTimeoutMs?: number;
  /**
   * Whether this is a machine-scoped command (in the server, only the listing of the targets): it
   * may take the process slot kept for these, so it never waits behind calls.
   */
  readonly isMachineCommand?: boolean;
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
  /** The server's budget for answer text, shared with the native backend; its own by default. */
  readonly answerBudget?: AnswerBudget;
}

/** Runs that never produced an envelope, other than output too long to read or never started. */
type ProcessFailureOutcome = Exclude<
  ProcessOutcome,
  "exited" | "output_overflow" | "not_started" | "withdrawn"
>;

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
 * What a call that never started tells its caller: no slot came before its timeout, so nothing
 * ran. Its data says so in the keys Orca's own client uses for a request it never sent
 * (`hasNoEffects` and `isRequestUnsent`, `src/cli/runtime/connection/client-error-recovery.ts` at
 * the pinned commit).
 */
const NOT_STARTED_MESSAGE =
  "No Orca CLI slot was free before the call's timeout; the call did not run, so it can be retried.";
/** What a call cancelled while it waited for a slot tells its caller: nothing ran. */
const WITHDRAWN_MESSAGE =
  "The call was cancelled while it waited for a free Orca CLI slot; it did not run.";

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
 * the call ran, and its answer was not read. A finished run's output is also charged to the call's
 * account in the server's budget for answer text (`AnswerBudget`, keyed by the queue: the target),
 * before its turn; a refusal there is `answerMemoryFullError`.
 */
export class CliInvoker implements CliCommandRunner {
  private readonly answerSlots: AnswerSlots;
  private readonly turns: AnswerTurns;
  private readonly answerBudget: AnswerBudget;

  /**
   * @param options - Program, environment, directory, concurrency, process runner, slots and
   *   the queue of answer steps.
   */
  constructor(private readonly options: CliInvokerOptions) {
    this.answerSlots = options.answerSlots ?? new AnswerSlots();
    this.turns = options.turns ?? new AnswerTurns();
    this.answerBudget = options.answerBudget ?? new AnswerBudget();
  }

  /**
   * {@inheritDoc CliCommandRunner.invoke}
   *
   * The answer's slot, when it took one, is kept by the call's run until the run closes, so the
   * answer stays counted until its last step has run: here when the invoker opened the run, else
   * by whoever opened it.
   */
  async invoke(invocation: CliInvocation): Promise<CliInvocationResult> {
    const timeLeft = startClock(lineTimeOf(invocation));
    const run = invocation.run ?? this.turns.open(invocation.signal);
    run.bind(invocation.context);
    const ticket = new AnswerTicket(this.answerSlots, invocation.queueKey);
    run.keep(() => ticket.finish());
    try {
      const output = await this.runQueued(invocation, { ticket, timeLeft, run });
      if (ticket.holdsSlot) {
        run.markHeavy();
      }
      chargeOutput(
        output,
        this.answerBudget.accountFor(run, invocation.queueKey),
        invocation.context,
      );
      return await readAnswer(output, invocation.context, run);
    } finally {
      if (invocation.run === undefined) {
        run.close();
      }
    }
  }

  /** Waits for the target's slots, then runs the process; a wait that ends started nothing. */
  private async runQueued(invocation: CliInvocation, call: QueuedCall): Promise<ProcessRunResult> {
    const endedWait = await this.holdTargetSlots(invocation, call);
    if (endedWait !== undefined) {
      return endedWait;
    }
    return await this.spawn(invocation, call);
  }

  /**
   * Takes the target's slots for the call. A long wait first takes a long-wait slot and only then
   * queues for a slot, so at most `longWaitLimiter`'s count of waits hold slots at once. Every
   * wait counts against the call's time.
   *
   * The call's run keeps both slots until it closes, not only until the process exits: the next
   * process on the target starts only once an answer already read has run its steps, so answers
   * read and waiting for their turns are at most the target's slots, whatever their size (an
   * answer past 1 MiB also keeps its large-answer ticket). The run frees each slot once, on every
   * way out.
   *
   * Only these two waits can end a call as never started: no process has been asked for while
   * they wait, and an error from the runner, asked for one after them, is never caught here.
   *
   * @returns `undefined` once the call holds its slots, or the result of a wait that ended first.
   */
  private async holdTargetSlots(
    invocation: CliInvocation,
    call: QueuedCall,
  ): Promise<ProcessRunResult | undefined> {
    const { queueKey, signal } = invocation;
    try {
      if (invocation.isLongWait === true) {
        call.run.keep(await this.options.longWaitLimiter.hold(queueKey, signal, call.timeLeft()));
      }
      call.run.keep(await this.options.limiter.hold(queueKey, signal, call.timeLeft()));
      return undefined;
    } catch (error) {
      return endedWaitOf(error);
    }
  }

  /**
   * Starts the process with this invoker's program, environment and directory, with what is left
   * of the call's time: the runner waits for one of the server's process slots within it first.
   * Its output past {@link FREE_ANSWER_BYTES} waits for the ticket's slot.
   */
  private spawn(invocation: CliInvocation, call: QueuedCall): Promise<ProcessRunResult> {
    return this.options.runProcess({
      executable: this.options.executable,
      args: invocation.argv,
      environment: this.options.environment,
      workingDirectory: this.options.workingDirectory,
      timeoutMs: call.timeLeft(),
      ...processTimeOf(invocation),
      kind: processKindOf(invocation),
      slotKey: invocation.queueKey,
      maxStdoutBytes: MAX_CLI_STDOUT_BYTES,
      largeOutput: { freeBytes: FREE_ANSWER_BYTES, admit: () => call.ticket.admit() },
      ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
    });
  }
}

/**
 * The result of a wait for one of the target's slots that ended before any process was asked
 * for: `withdrawn` when the caller cancelled it, `not_started` when its time ran out.
 *
 * @throws The error itself when it is not one of those two waits' own.
 */
function endedWaitOf(error: unknown): ProcessRunResult {
  if (error instanceof QueueWaitAbortedError) {
    return { outcome: "withdrawn", exitCode: null, stdout: "", stderr: "" };
  }
  if (error instanceof QueueWaitTimedOutError) {
    return { outcome: "not_started", exitCode: null, stdout: "", stderr: "" };
  }
  throw error;
}

/** One call on its way to a process: its answer's ticket, its run and what is left of its time. */
interface QueuedCall {
  readonly ticket: AnswerTicket;
  /** The call's run, which keeps the target's slots it took until it closes. */
  readonly run: AnswerRun;
  /** The milliseconds left of the call's time, at least 1. */
  readonly timeLeft: () => number;
}

/** The shortest time a wait or a process is given, so a call at its deadline still gets a valid one. */
const MIN_TIME_LEFT_MS = 1;

/**
 * Starts a call's clock.
 *
 * @returns The milliseconds left of `timeoutMs` since now, at least {@link MIN_TIME_LEFT_MS}.
 */
function startClock(timeoutMs: number): () => number {
  const startedAt = performance.now();
  return () => Math.max(MIN_TIME_LEFT_MS, Math.ceil(timeoutMs - (performance.now() - startedAt)));
}

/** How long a call may spend in line: its whole time, but a long wait no more than its line time. */
function lineTimeOf(invocation: CliInvocation): number {
  if (invocation.isLongWait !== true || invocation.lineTimeoutMs === undefined) {
    return invocation.timeoutMs;
  }
  return Math.min(invocation.timeoutMs, invocation.lineTimeoutMs);
}

/**
 * How long a call's process may run once it starts. A long wait's gets the call's whole time
 * however long it waited, so its time in line never cuts short the wait Orca ends by its own
 * timeout; any other call's gets what is left, and starts only with the floor for its whole time.
 */
function processTimeOf(
  invocation: CliInvocation,
): Pick<ProcessRunRequest, "processTimeoutMs" | "startFloorMs"> {
  if (invocation.isLongWait === true) {
    return { processTimeoutMs: invocation.timeoutMs };
  }
  return { startFloorMs: startFloorFor(invocation.timeoutMs) };
}

/** The kind of process slot a call takes. */
function processKindOf(invocation: CliInvocation): ProcessKind {
  if (invocation.isMachineCommand === true) {
    return "machine";
  }
  return invocation.isLongWait === true ? "long-wait" : "call";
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

/**
 * Charges a finished run's output to the call's account, before its turn. Output of a run that
 * ended any other way is dropped unread at once, so it takes nothing.
 *
 * @throws OrcaBackendError `answerMemoryFullError` when the budget refuses it.
 */
function chargeOutput(
  output: ProcessRunResult,
  account: AnswerAccount,
  context: CallContext,
): void {
  if (output.outcome === "exited" && !account.charge(output.stdout.length)) {
    throw answerMemoryFullError(context);
  }
}

/** The error for a run that ended without an envelope to read. */
function processFailure(
  outcome: Exclude<ProcessOutcome, "exited">,
  context: CallContext,
): OrcaBackendError {
  if (outcome === "output_overflow") {
    return answerTooLargeError(context);
  }
  if (outcome === "not_started" || outcome === "withdrawn") {
    return unsentError(context, outcome);
  }
  const failure = PROCESS_FAILURES[outcome];
  return callError(context, failure.code, failure.message);
}

/**
 * The error for a call that never started: `timeout` when no slot came before its time ran out,
 * `cancelled` when it was aborted while it waited. Either way it did not run, and says so in this
 * server's own flag (`serverNeverStarted`), which nothing Orca sends can set.
 */
function unsentError(context: CallContext, outcome: "not_started" | "withdrawn"): OrcaBackendError {
  return outcome === "not_started"
    ? neverStartedError(context, "timeout", NOT_STARTED_MESSAGE)
    : neverStartedError(context, "cancelled", WITHDRAWN_MESSAGE);
}

/** The configuration a production {@link CliInvoker} is built from. */
export interface CliInvokerConfiguration {
  /** `ORCA_CLI_PATH`. */
  readonly cliPath?: string;
  /** `ORCA_USER_DATA_PATH`. */
  readonly orcaUserDataPath?: string;
  /** `ORCA_MCP_CLI_CONCURRENCY`: each target's slots. */
  readonly concurrency: number;
  /**
   * `ORCA_MCP_CLI_PROCESSES`: the server's process slots, shared by every target. When unset the
   * process's slots keep the size they have.
   */
  readonly processes?: number;
  /** The server's environment, `process.env` by default. */
  readonly variables?: Readonly<Record<string, string | undefined>>;
  /** The server's slots for large answers; a set of its own by default. */
  readonly answerSlots?: AnswerSlots;
  /** The server's queue of answer steps; a queue of its own by default. */
  readonly turns?: AnswerTurns;
  /** The server's budget for answer text; a budget of its own by default. */
  readonly answerBudget?: AnswerBudget;
}

/**
 * Builds the production invoker: the real spawner, the allow-listed environment and the neutral
 * working directory. It sizes this process's process slots (`SERVER_PROCESS_SLOTS`), which every
 * run of the real spawner takes, the CLI's version probe included.
 *
 * @param configuration - CLI path, Orca data directory, concurrency and process slots from
 *   `loadEnv`.
 * @returns The invoker.
 */
export function createCliInvoker(configuration: CliInvokerConfiguration): CliInvoker {
  if (configuration.processes !== undefined) {
    SERVER_PROCESS_SLOTS.resize(configuration.processes);
  }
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
    ...(configuration.answerBudget === undefined
      ? {}
      : { answerBudget: configuration.answerBudget }),
  });
}
