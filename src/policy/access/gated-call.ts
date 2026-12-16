/**
 * One call to Orca on behalf of a tool, resource, prompt or sandbox script, through the policy
 * gate. See the developer note at the top of `curated-operation.ts` for how tools use it.
 */
import type { z } from "zod";
import { answerCancelledError } from "../../backend/_shared/answer-limits.js";
import type { AnswerRun, AnswerStep } from "../../backend/_shared/answer-turns.js";
import type { BackendResult } from "../../backend/backend.js";
import { MAX_CLI_STDOUT_BYTES } from "../../backend/cli/cli-invocation.js";
import {
  DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  isOrcaBackendError,
  type OrcaBackendError,
  type OrcaBackendErrorCode,
} from "../../backend/errors.js";
import type { BackendCallOptions, CliArgs } from "../../backend/request.js";
import { formatOperationAddress, type OperationAddress } from "../../catalog/operation.js";
import type { Target, TargetName } from "../../fleet/target.js";
import { isWithheldValue, ROW_BUDGET } from "../../redaction.js";
import type { AuthContext } from "../auth-context.js";
import type {
  PolicyCall,
  PolicyDenialReason,
  PolicyExecution,
  PolicyGate,
  RequestOrigin,
} from "../gate.js";
import type { TransportMode } from "../tier.js";
import {
  buildCliArgs,
  CuratedArgumentError,
  type CuratedInput,
  type CuratedOperation,
} from "./curated-operation.js";

/**
 * The output limit curated calls ask the backend for. The backend cuts a longer result into
 * string pages, which no typed tool can read, so curated calls ask for the whole answer and page
 * it by item themselves. It equals the backend's own cap on what the CLI may print: the result's
 * compact JSON is always smaller than the indented envelope the CLI printed, so any answer the
 * backend accepted arrives whole.
 */
export const CURATED_ANSWER_LIMIT_BYTES = MAX_CLI_STDOUT_BYTES;

/** Who is calling and on whose behalf; the same for every call one tool call makes. */
export interface GatedCaller {
  /** The only path to Orca. */
  readonly gate: PolicyGate;
  /** The caller, as the transport established it. */
  readonly auth: AuthContext;
  /** How the caller reached this server. */
  readonly mode: TransportMode;
  /** The MCP tool, resource or prompt making the call, for the audit log. */
  readonly tool: string;
  /** Which part of the server asks; `tool` by default. */
  readonly origin?: RequestOrigin;
  /** Aborts the call, for example when the client cancels its request. */
  readonly signal?: AbortSignal;
}

/** One call: where, what and with which arguments. */
export interface GatedRequest<Answer> {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  readonly operation: CuratedOperation<Answer>;
  readonly input?: CuratedInput;
  /** Gives up after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
}

/** Every way a gated call can fail: the backend's codes, plus an answer this server cannot read. */
export type GatedFailureCode = OrcaBackendErrorCode | "unexpected_answer";

/**
 * This server's own words for each way a gated call can fail: the backend's sentence for each of
 * its codes, and one for an answer this server cannot read. Tools, resources and sandbox scripts
 * use these, so a code reads the same wherever it is reported.
 */
export const GATED_FAILURE_WORDS: Readonly<Record<GatedFailureCode, string>> = {
  ...DEFAULT_ORCA_BACKEND_ERROR_MESSAGES,
  unexpected_answer:
    "Orca answered in a form this server does not read, with more than it reads at once, or with more rows than it checks for secrets; the call ran.",
};

/** A failed call, safe to show to a client. */
export interface GatedFailure {
  readonly code: GatedFailureCode;
  /** This server's own words; never raw output, never Orca's text. */
  readonly message: string;
  /**
   * Orca's own explanation, as the target worded it (redacted at the strict level and cut): a
   * client sees it only under an `untrusted` key.
   */
  readonly untrustedMessage?: string;
  /** The operation, when the failure concerns it. */
  readonly operation?: OperationAddress;
  /** Orca's own error code, when Orca refused the call. */
  readonly orcaCode?: string;
  /** Whether calling again unchanged may succeed. */
  readonly retryable: boolean;
  /**
   * This server never started the call, so Orca was not asked: copied only from the backend
   * error's own flag (`OrcaBackendError.serverNeverStarted`), never from Orca's data.
   */
  readonly serverNeverStarted?: true;
  /**
   * The target answered another call of the same read, so it was reached and accepted this
   * server's pairing, though this call never started: set only by a read made of two calls (the
   * agent inventory), from the other call's success; never from Orca's data.
   */
  readonly targetAnswered?: true;
}

/** What happened to one gated call. */
export type GatedOutcome<Answer> =
  | { readonly status: "succeeded"; readonly target: TargetName; readonly answer: Answer }
  | {
      readonly status: "denied";
      readonly target: TargetName;
      /** The operation the gate refused. */
      readonly operation: OperationAddress;
      /** Why the policy gate refused. */
      readonly reason: PolicyDenialReason;
      /** The gate's client-safe explanation. */
      readonly message: string;
    }
  | { readonly status: "failed"; readonly target: TargetName; readonly failure: GatedFailure };

/** A gated outcome other than success. */
export type GatedRefusal = Exclude<GatedOutcome<unknown>, { readonly status: "succeeded" }>;

/**
 * Calls one curated operation on one target through the policy gate and reads its answer.
 * Arguments that break the operation's rules are refused before the gate is called.
 *
 * @param caller - Who is calling, for which tool, with the gate and an optional abort signal.
 * @param request - Target, operation, arguments and an optional timeout.
 * @returns The parsed answer, the gate's denial, or a client-safe failure. Never rejects for
 *   any of these.
 * @example
 * const outcome = await callGated(caller, { target, operation: WORKTREE_PS_OPERATION });
 * if (outcome.status === "succeeded") use(outcome.answer.worktrees);
 */
export async function callGated<Answer>(
  caller: GatedCaller,
  request: GatedRequest<Answer>,
): Promise<GatedOutcome<Answer>> {
  const target = request.target.name;
  const args = tryBuildArgs(request);
  if (!("kind" in args)) {
    return { status: "failed", target, failure: args };
  }
  const call: CallBeforeRun = {
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation: request.operation.address,
    args,
    options: callOptions(caller, request),
  };
  const scope = { target, operation: request.operation };
  return executeInRun(caller, call, (execution, run) => toGatedOutcome(execution, scope, run));
}

/** A gate call as its caller builds it, before `executeInRun` adds the run. */
export type CallBeforeRun = Omit<PolicyCall, "options"> & { readonly options?: BackendCallOptions };

/**
 * Runs one call through the gate in an answer run of its own and reads its answer in that run:
 * opens the run in the gate's queue of answer steps, passes it to the backend, reads the
 * execution with it, and closes the run whatever happens. The run frees what it keeps (the
 * answer's large-answer slot) at the next check phase after it closes, so after the work of the
 * last step `read` was granted, including the caller's output built in that step's microtasks.
 * Every caller of `gate.execute` goes through here, so no answer is read outside the turns.
 *
 * @param caller - Who is calling, with the gate and an optional abort signal.
 * @param call - The gate call; its `options.answerRun` is set here.
 * @param read - Reads the execution, taking the turns of the gate's own steps in the run.
 * @returns What `read` returns.
 */
export async function executeInRun<Outcome>(
  caller: GatedCaller,
  call: CallBeforeRun,
  read: (execution: PolicyExecution, run: AnswerRun) => Promise<Outcome>,
): Promise<Outcome> {
  const run = caller.gate.turns.open(caller.signal);
  try {
    const options = { ...call.options, answerRun: run };
    const execution = await caller.gate.execute({ ...call, options });
    return await read(execution, run);
  } finally {
    run.close();
  }
}

/**
 * Waits for the turn of one of the gate's own steps. The backend has finished by then, so a call
 * cancelled meanwhile has run in Orca: its failure is `cancelled`, not retryable, and says so.
 *
 * @param run - The call's run.
 * @param step - The step.
 * @param operation - The call's operation, for the failure.
 * @returns Nothing when the step may run; the failure to return when the call was cancelled.
 */
export async function waitForGateStep(
  run: AnswerRun,
  step: AnswerStep,
  operation: OperationAddress,
): Promise<GatedFailure | undefined> {
  try {
    await run.turn(step);
    return undefined;
  } catch (error) {
    return fromBackendError(
      isOrcaBackendError(error) ? error : answerCancelledError({ operation }),
    );
  }
}

/** The arguments, or the `invalid_arguments` failure that refuses them. */
function tryBuildArgs(request: GatedRequest<unknown>): CliArgs | GatedFailure {
  try {
    return buildCliArgs(request.operation, request.input ?? {});
  } catch (error) {
    if (!(error instanceof CuratedArgumentError)) {
      throw error;
    }
    return {
      code: "invalid_arguments",
      message: error.message,
      operation: request.operation.address,
      retryable: false,
    };
  }
}

/** The whole answer, with the request's timeout and the caller's abort signal. */
function callOptions(caller: GatedCaller, request: GatedRequest<unknown>): BackendCallOptions {
  return {
    outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(caller.signal === undefined ? {} : { signal: caller.signal }),
  };
}

/** What reading an answer needs of an operation: its address and its answer's schema. */
export interface AnsweredOperation<Answer> {
  readonly address: OperationAddress;
  /** The part of Orca's answer the caller reads. */
  readonly answer: z.ZodType<Answer>;
}

/** Which call an execution belongs to. */
export interface ExecutionScope<Answer> {
  readonly target: TargetName;
  readonly operation: AnsweredOperation<Answer>;
}

/**
 * Turns the gate's execution of one call into an outcome: the gate's denial, the backend's
 * failure, or the answer read with the operation's schema.
 *
 * @param execution - What the gate did with the call.
 * @param scope - The target and the operation the call was for.
 * @returns The outcome; an answer the schema does not read, one cut short, or one withheld for its
 *   rows, is `unexpected_answer`.
 */
export async function toGatedOutcome<Answer>(
  execution: PolicyExecution,
  scope: ExecutionScope<Answer>,
  run: AnswerRun,
): Promise<GatedOutcome<Answer>> {
  const { target, operation } = scope;
  if (execution.status === "denied") {
    const { reason, message } = execution.decision;
    return { status: "denied", target, operation: operation.address, reason, message };
  }
  if (execution.status === "failed") {
    return { status: "failed", target, failure: fromBackendError(execution.error) };
  }
  return readAnswer(execution.result, scope, run);
}

/**
 * Validates a successful result against the operation's answer schema, in the call's turn, then
 * waits for the turn of the caller's output.
 */
async function readAnswer<Answer>(
  result: BackendResult,
  scope: ExecutionScope<Answer>,
  run: AnswerRun,
): Promise<GatedOutcome<Answer>> {
  const { target } = scope;
  const operation = scope.operation.address;
  if (result.meta.truncated) {
    const message = `Orca's answer to ${formatOperationAddress(operation)} is larger than this server reads at once.`;
    return { status: "failed", target, failure: unexpectedAnswer(operation, message) };
  }
  const dropped = await waitForGateStep(run, "gate-redaction", operation);
  if (dropped !== undefined) {
    return { status: "failed", target, failure: dropped };
  }
  const outcome = checkedAnswer(result, scope);
  const droppedAtOutput = await waitForGateStep(run, "tool-output", operation);
  return droppedAtOutput === undefined
    ? outcome
    : { status: "failed", target, failure: droppedAtOutput };
}

/** A result read with the operation's schema, or the failure for one withheld or not read. */
function checkedAnswer<Answer>(
  result: BackendResult,
  scope: ExecutionScope<Answer>,
): GatedOutcome<Answer> {
  const { target } = scope;
  const operation = scope.operation.address;
  if (isWithheldValue(result.data)) {
    return { status: "failed", target, failure: withheldAnswer(operation) };
  }
  const parsed = scope.operation.answer.safeParse(result.data);
  if (!parsed.success) {
    const message = `Orca answered ${formatOperationAddress(operation)} in a form this server does not read; the target's Orca may be a different version from the one this server was built for.`;
    return { status: "failed", target, failure: unexpectedAnswer(operation, message) };
  }
  return { status: "succeeded", target, answer: parsed.data };
}

/**
 * The client-safe fields of a backend error, as a gated failure. Orca's error data is left out.
 *
 * @param error - The error the backend raised for a call the gate allowed.
 * @returns Its code, this server's words, retryability, and the operation, Orca's code and Orca's
 *   own explanation where known.
 */
export function fromBackendError(error: OrcaBackendError): GatedFailure {
  const client = error.toClientError();
  return {
    code: client.code,
    message: client.message,
    retryable: client.retryable,
    ...(client.operation === undefined ? {} : { operation: client.operation }),
    ...(client.orcaCode === undefined ? {} : { orcaCode: client.orcaCode }),
    ...(client.untrusted === undefined ? {} : { untrustedMessage: client.untrusted.message }),
    ...(error.serverNeverStarted === true ? { serverNeverStarted: true } : {}),
  };
}

/**
 * The failure for an answer the redactor withheld whole because it has more rows than it checks
 * for secrets (`ROW_BUDGET` in `redaction.ts`): the answer is this server's to refuse, not Orca's,
 * so a caller is never handed the stand-in as Orca's value. The call ran, so the words say that a
 * call that changes something has taken effect. Typed and untyped calls both use it.
 *
 * @param operation - The operation whose answer was withheld.
 * @returns An `unexpected_answer` failure that says what happened and what to ask for instead.
 */
export function withheldAnswer(operation: OperationAddress): GatedFailure {
  const message =
    `Orca ran ${formatOperationAddress(operation)}, but its answer has more rows than this ` +
    `server checks for secrets (${ROW_BUDGET.toLocaleString("en-US")}), so it was withheld. Ask ` +
    "for less: a narrower path, a limit or a page. If the call changes something, it has taken " +
    "effect: check before you retry it.";
  return unexpectedAnswer(operation, message);
}

/** An answer this server cannot read. Retrying the same call would get the same answer. */
function unexpectedAnswer(operation: OperationAddress, message: string): GatedFailure {
  return { code: "unexpected_answer", message, operation, retryable: false };
}
