/**
 * One call to any Orca CLI command or runtime method a caller names, through the policy gate: the
 * shared path for the catalog's run tools and the sandbox's `orca.run`. Unlike a curated call, the
 * caller chooses the operation and its arguments, so everything that keeps such a call safe is
 * done by the gate (`authorize`: the arguments checked against the pinned catalogs, the class of
 * the call, a class limit, the tier matrix and a confirmation) and by the backends' pins. This
 * module adds only what a free-form call needs around them: it refuses arguments of the other
 * surface, asks for the whole answer, removes secrets from it at the content level, and returns
 * the class the gate applied and the backend that answered.
 *
 * A caller that shows answers in pages (`paging`: the run tools) gets an answer too long for its
 * output as the first page of the answer's final JSON text, and the rest is kept for it by the
 * gate (`keepRemainder`), from the same text, in the same turn: so what is kept has passed every
 * step the first page passed, and the pages join back to exactly that text.
 */
import { answerCancelledError } from "../../backend/_shared/answer-limits.js";
import type { AnswerRun } from "../../backend/_shared/answer-turns.js";
import type { BackendKind, BackendResult } from "../../backend/backend.js";
import type { BackendArgs, BackendCallOptions, CliFlags, RpcArgs } from "../../backend/request.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../../catalog/operation.js";
import type { Target, TargetName } from "../../fleet/target.js";
import { isWithheldValue, redactValue } from "../../redaction.js";
import { pageEnd } from "../answer-pages.js";
import type { ConfirmFn } from "../confirmation.js";
import type {
  PolicyAllowed,
  PolicyDenialReason,
  PolicyExecution,
  RemainderKeeper,
} from "../gate.js";
import {
  type CallBeforeRun,
  CURATED_ANSWER_LIMIT_BYTES,
  executeInRun,
  fromBackendError,
  type GatedCaller,
  type GatedFailure,
  waitForGateStep,
  withheldAnswer,
} from "./gated-call.js";

/** One call: where, which operation and with which arguments. */
export interface CatalogCallRequest {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  /** The command or method, as the caller named it; an alias runs as its command. */
  readonly operation: OperationAddress;
  /** A `cli:` call's positional arguments, in order. */
  readonly positionals?: readonly string[];
  /** A `cli:` call's flags by name, without dashes. */
  readonly flags?: CliFlags;
  /** An `rpc:` call's parameters: one JSON object. */
  readonly params?: RpcArgs["params"];
  /** When set, the call runs only if the gate applies exactly this class (`PolicyRequest.classLimit`). */
  readonly classLimit?: OperationClass;
  /** Asks a person to confirm, where the caller's tier needs it. */
  readonly confirm?: ConfirmFn;
  /** Gives up after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
  /** Set by a caller that shows a long answer in pages; without it, an answer is returned whole. */
  readonly paging?: AnswerPaging;
}

/** Where a caller's first page of a long answer ends. */
export interface FirstPageCut {
  /** The answer's JSON text: `JSON.stringify` of the answer's `data`, exactly. */
  readonly text: string;
  /** How many of its characters fit the caller's first page, with room for a cursor. */
  readonly fitted: number;
}

/** How a caller shows an answer too long for one of its outputs. */
export interface AnswerPaging {
  /**
   * Where the first page of the answer ends, or `undefined` when the caller shows it whole. Runs
   * in the call's `tool-output` turn.
   *
   * @param answer - The answer as it would be returned whole.
   * @returns The answer's JSON text and how much of it fits, or `undefined`.
   */
  readonly cutFirstPage: (answer: CatalogCallAnswer) => FirstPageCut | undefined;
}

/** What one catalog call did. Every variant names the target and the operation as asked for. */
export type CatalogCallOutcome =
  | {
      readonly status: "succeeded";
      readonly target: TargetName;
      readonly operation: OperationAddress;
      /** The class the gate applied, or undefined for an unclassified command. */
      readonly operationClass: OperationClass | undefined;
      /** True when a person confirmed the call. */
      readonly confirmedByHuman: boolean;
      /** The backend that answered: the CLI for `cli:` operations, the native one for `rpc:`. */
      readonly backend: BackendKind;
      /**
       * Orca's answer, with secrets removed at the content level; observed content, not
       * instructions. With `truncated`, the first page of its JSON text instead.
       */
      readonly data: unknown;
      /** Present and true when `data` is the first page of the answer's JSON text. */
      readonly truncated?: true;
      /** The cursor to the rest of the answer, when it is kept for the caller. */
      readonly nextCursor?: string;
    }
  | {
      readonly status: "denied";
      readonly target: TargetName;
      readonly operation: OperationAddress;
      readonly operationClass?: OperationClass;
      /** Why the policy gate refused. */
      readonly reason: PolicyDenialReason;
      /** The gate's client-safe explanation. */
      readonly message: string;
    }
  | {
      readonly status: "failed";
      readonly target: TargetName;
      readonly operation: OperationAddress;
      /** The class the gate applied, when it allowed the call before it failed. */
      readonly operationClass?: OperationClass;
      readonly failure: GatedFailure;
    };

/** A catalog call that succeeded. */
export type CatalogCallAnswer = Extract<CatalogCallOutcome, { readonly status: "succeeded" }>;

/** Why an `rpc:` call with CLI arguments is refused. */
export const RPC_TAKES_PARAMS =
  "An rpc: operation takes its arguments as `params`, one JSON object, never positionals or flags.";
/** Why a `cli:` call with parameters is refused. */
export const CLI_TAKES_POSITIONALS_AND_FLAGS =
  "A cli: operation takes positionals and flags, never `params`.";

/**
 * Runs one CLI command or runtime method on one target through the policy gate.
 *
 * @param caller - Who is calling, for which tool, with the gate and an optional abort signal.
 * @param request - Target, operation, arguments, an optional class limit and confirm function.
 * @returns The redacted answer with the class applied and the backend that answered, the gate's
 *   denial, or a client-safe failure: `invalid_arguments` for arguments of the other surface
 *   (they never reach the gate), and `unexpected_answer` for an answer larger than this server
 *   reads at once or with more rows than it checks for secrets. Never rejects for any of these.
 * @example
 * const outcome = await callCatalogOperation(caller, {
 *   target, operation: parseOperationAddress("cli:worktree list"), classLimit: "read",
 * });
 */
export async function callCatalogOperation(
  caller: GatedCaller,
  request: CatalogCallRequest,
): Promise<CatalogCallOutcome> {
  const where = { target: request.target.name, operation: request.operation };
  const mixed = findMixedArguments(request);
  if (mixed !== undefined) {
    return { status: "failed", ...where, failure: mixed };
  }
  const call = buildPolicyCall(caller, request);
  return executeInRun(caller, call, (execution, run) => catalogOutcome(execution, request, run));
}

/** The outcome of one execution: the gate's denial, the backend's failure, or the read answer. */
async function catalogOutcome(
  execution: PolicyExecution,
  request: CatalogCallRequest,
  run: AnswerRun,
): Promise<CatalogCallOutcome> {
  const where = { target: request.target.name, operation: request.operation };
  if (execution.status === "denied") {
    const { reason, message, operationClass } = execution.decision;
    return { status: "denied", ...where, reason, message, ...withClass(operationClass) };
  }
  if (execution.status === "failed") {
    const failure = fromBackendError(execution.error);
    return {
      status: "failed",
      ...where,
      failure,
      ...withClass(execution.decision?.operationClass),
    };
  }
  return readAnswer(execution, request, run);
}

/** The gate call: the caller's identity, the command and its arguments, and the call's limits. */
function buildPolicyCall(caller: GatedCaller, request: CatalogCallRequest): CallBeforeRun {
  return {
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation: request.operation,
    args: argsOf(request),
    ...(request.classLimit === undefined ? {} : { classLimit: request.classLimit }),
    ...(request.confirm === undefined ? {} : { confirm: request.confirm }),
    options: callOptions(caller, request),
  };
}

/** The backend arguments of a call, by its surface. */
function argsOf(request: CatalogCallRequest): BackendArgs {
  if (request.operation.surface === "rpc") {
    return request.params === undefined ? { kind: "rpc" } : { kind: "rpc", params: request.params };
  }
  return { kind: "cli", positionals: request.positionals ?? [], flags: request.flags ?? {} };
}

/** The failure for arguments of the other surface, or undefined when they fit the operation. */
function findMixedArguments(request: CatalogCallRequest): GatedFailure | undefined {
  const isRpc = request.operation.surface === "rpc";
  const hasCliArguments = request.positionals !== undefined || request.flags !== undefined;
  if (isRpc ? !hasCliArguments : request.params === undefined) {
    return undefined;
  }
  const message = isRpc ? RPC_TAKES_PARAMS : CLI_TAKES_POSITIONALS_AND_FLAGS;
  return { code: "invalid_arguments", message, operation: request.operation, retryable: false };
}

/** The whole answer, with the request's timeout and the caller's abort signal. */
function callOptions(caller: GatedCaller, request: CatalogCallRequest): BackendCallOptions {
  return {
    outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(caller.signal === undefined ? {} : { signal: caller.signal }),
  };
}

/** A call the gate allowed and the backend answered, with the gate's keeper when it gave one. */
interface AnsweredExecution {
  readonly decision: PolicyAllowed;
  readonly result: BackendResult;
  readonly keepRemainder?: RemainderKeeper;
}

/**
 * A successful call's answer, redacted in the call's turn (the gate's redaction pass), or a
 * failure when it was cut at the limit or withheld whole for its rows: the stand-in is never
 * handed on as Orca's value. The caller's first page is cut, and the rest kept, in the turn of
 * the last step.
 */
async function readAnswer(
  answered: AnsweredExecution,
  request: CatalogCallRequest,
  run: AnswerRun,
): Promise<CatalogCallOutcome> {
  const { decision, result } = answered;
  const where = { target: request.target.name, operation: request.operation };
  const failed = failureOf(where, decision.operationClass);
  if (result.meta.truncated) {
    return failed(tooLarge(where.operation));
  }
  const dropped = await waitForGateStep(run, "gate-redaction", where.operation);
  if (dropped !== undefined) {
    return failed(dropped);
  }
  const data = redactValue(result.data, "content");
  const droppedAtOutput = await waitForGateStep(run, "tool-output", where.operation);
  if (droppedAtOutput !== undefined || isWithheldValue(data)) {
    return failed(droppedAtOutput ?? withheldAnswer(where.operation));
  }
  const { operationClass, confirmedByHuman } = decision;
  const answer = { ...where, operationClass, confirmedByHuman, backend: result.meta.backend, data };
  return inPages({ status: "succeeded", ...answer }, request.paging, answered.keepRemainder);
}

/** Builds the failure of a call the gate allowed, with the class it applied. */
function failureOf(
  where: { readonly target: TargetName; readonly operation: OperationAddress },
  operationClass: OperationClass | undefined,
): (failure: GatedFailure) => CatalogCallOutcome {
  return (failure) => ({ status: "failed", ...where, failure, ...withClass(operationClass) });
}

/**
 * The answer whole, or the first page of its JSON text with the rest kept for the caller. A page
 * is never empty (`pageEnd`), so reading the pages always ends. The rest is not kept when the
 * caller may own none, or the store has no room for it: the page is still marked `truncated`.
 */
function inPages(
  answer: CatalogCallAnswer,
  paging: AnswerPaging | undefined,
  keep: RemainderKeeper | undefined,
): CatalogCallOutcome {
  const cut = paging?.cutFirstPage(answer);
  if (cut === undefined) {
    return answer;
  }
  const end = pageEnd(cut.text, cut.fitted);
  const rest = cut.text.slice(end);
  if (rest.length === 0) {
    // The whole text fits as one page: nothing was cut, so nothing is marked.
    return { ...answer, data: cut.text };
  }
  const kept = keep === undefined ? {} : keepRest(keep, rest, answer);
  if ("failure" in kept) {
    const where = { target: answer.target, operation: answer.operation };
    return failureOf(where, answer.operationClass)(kept.failure);
  }
  return { ...answer, data: cut.text.slice(0, end), truncated: true, ...kept };
}

/**
 * Keeps the rest through the gate's keeper, in the turn the page was cut in. A call whose run was
 * dropped (cancelled) by then fails as one cancelled at any step after the backend.
 */
function keepRest(
  keep: RemainderKeeper,
  rest: string,
  answer: CatalogCallAnswer,
): { readonly nextCursor?: string } | { readonly failure: GatedFailure } {
  try {
    const nextCursor = keep(rest);
    return nextCursor === undefined ? {} : { nextCursor };
  } catch {
    // The keeper throws only when the run was dropped: here, by the caller's cancellation.
    return { failure: fromBackendError(answerCancelledError({ operation: answer.operation })) };
  }
}

/** The class field, only when there is a class. */
function withClass(operationClass: OperationClass | undefined): {
  operationClass?: OperationClass;
} {
  return operationClass === undefined ? {} : { operationClass };
}

/**
 * An answer cut at the output limit. The limit is the CLI backend's own cap on what the CLI may
 * print (64 MiB), and the native backend refuses, unread, a staged answer over 20 Mi characters
 * (at most 60 MiB in UTF-8), so this happens only when the answer is larger than this server
 * reads at all; a string page of it is never returned, because a page boundary could split a
 * secret the redactor would otherwise remove.
 */
function tooLarge(operation: OperationAddress): GatedFailure {
  const message = `Orca's answer to ${formatOperationAddress(operation)} is larger than this server reads at once.`;
  return { code: "unexpected_answer", message, operation, retryable: false };
}
