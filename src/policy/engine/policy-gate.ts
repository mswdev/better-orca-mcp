import { randomUUID } from "node:crypto";
import type { BackendResult, BackendRouter } from "../../backend/backend.js";
import {
  isOrcaBackendError,
  OrcaBackendError,
  type ReadonlyJsonValue,
} from "../../backend/errors.js";
import type { BackendArgs } from "../../backend/request.js";
import { assertArgsMatchOperation } from "../../backend/request.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { formatOperationAddress, isValidOperationAddress } from "../../catalog/operation.js";
import { redactLiteralValues, redactLiteralValuesIn } from "../../redaction.js";
import type { AuditEvent, AuditedCall, AuditSink } from "../audit-event.js";
import type {
  PolicyAllowed,
  PolicyCall,
  PolicyDecision,
  PolicyExecution,
  PolicyGate,
  PolicyQuery,
  PolicyRequest,
} from "../gate.js";
import { type AuthorizeDependencies, authorize } from "./authorize.js";
import { hasFlagLikePositional, listCommandPaths } from "./command-paths.js";
import { findCallSecrets, removeAnswerSecrets } from "./rpc-check.js";

/** The client-safe message when a call is refused because its decision went unrecorded. */
export const AUDIT_UNAVAILABLE_MESSAGE =
  "The call was not run because the audit log could not record it.";
/** The client-safe message for an operation address that is not well formed. */
export const INVALID_OPERATION_MESSAGE = "The operation address is not valid.";
/** The client-safe message for a positional argument Orca would read as a flag. */
export const FLAG_LIKE_POSITIONAL_MESSAGE =
  'A positional argument may not start with "--", because Orca would read it as a flag; pass flags as flags.';

/** Everything the gate needs, injected so tests can pass hand-written fakes. */
export interface PolicyGateOptions extends AuthorizeDependencies {
  /** Picks the backend for each allowed call. */
  readonly router: BackendRouter;
  /** Receives one event per decision and per finished call. */
  readonly audit: AuditSink;
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly clock?: () => number;
  /** A fresh id for each call; `randomUUID` by default. */
  readonly createCallId?: () => string;
}

/** Every execution except a denial: a call that ran, or one that failed. */
type FinishedExecution = Exclude<PolicyExecution, { readonly status: "denied" }>;

/**
 * The policy gate: the single path from tools, resources, prompts and sandbox scripts to Orca.
 * Each call is checked (operation address, arguments against the operation), authorized, audited,
 * routed and run, and its outcome audited with its duration.
 *
 * Audit failure policy: a call runs only once its decision has been recorded. When the audit sink
 * cannot record the decision, an allowed call is refused (`failed`, `internal`) without reaching a
 * backend. An outcome that cannot be recorded does not change the result, because the call has
 * already run.
 */
export class AuditedPolicyGate implements PolicyGate {
  private readonly clock: () => number;
  private readonly createCallId: () => string;

  /**
   * @param options - Classification lookup, policy settings, router, audit sink, clock and id source.
   */
  constructor(private readonly options: PolicyGateOptions) {
    this.clock = options.clock ?? Date.now;
    this.createCallId = options.createCallId ?? randomUUID;
  }

  /**
   * Decides whether a request may run, asking the human when the tier requires it. Calls no
   * backend. A denial is recorded as one decision event with the arguments given, because a
   * refused attempt to act belongs in the audit log; an allowance is not recorded, because the
   * call that follows through `execute` records its own decision. A denial stands even when the
   * audit sink cannot record it.
   *
   * @param request - Caller, transport, origin, target and operation, and the call's arguments
   *   when they are known.
   * @returns The decision.
   */
  async authorize(request: PolicyQuery): Promise<PolicyDecision> {
    const decision = await authorize(request, this.options);
    if (!decision.allowed) {
      const audited = this.describeCall(request);
      await this.recordQuietly(() => this.decisionEvent(audited, decision, request.args));
    }
    return decision;
  }

  /**
   * Checks, authorizes, audits and runs one call. Never rejects.
   *
   * @param call - The request plus arguments and limits.
   * @returns `denied`, `succeeded`, or `failed` with a client-safe `OrcaBackendError`.
   */
  async execute(call: PolicyCall): Promise<PolicyExecution> {
    try {
      return await this.executeChecked(call, this.describeCall(call));
    } catch {
      return this.failUnexpectedly(call);
    }
  }

  /** Every step of one call, in order. */
  private async executeChecked(call: PolicyCall, audited: AuditedCall): Promise<PolicyExecution> {
    const invalid = findInvalidCall(call, this.options.lookup);
    if (invalid !== undefined) {
      const failure = { status: "failed", error: invalid } as const;
      await this.recordQuietly(() => this.outcomeEvent(audited, failure, 0));
      return failure;
    }
    const decision = await authorize(call, this.options);
    const isRecorded = await this.recordDecision(audited, decision, call);
    if (!decision.allowed) {
      return { status: "denied", decision };
    }
    if (!isRecorded) {
      return { status: "failed", decision, error: auditUnavailableError(call) };
    }
    return this.runAllowed(call, audited, decision);
  }

  /** Runs an allowed call and records its outcome. */
  private async runAllowed(
    call: PolicyCall,
    audited: AuditedCall,
    decision: PolicyAllowed,
  ): Promise<PolicyExecution> {
    const startedAt = this.clock();
    const execution = await this.callBackend(call, decision);
    const durationMs = this.clock() - startedAt;
    await this.recordQuietly(() => this.outcomeEvent(audited, execution, durationMs));
    return execution;
  }

  /**
   * Routes and runs the call, turning every failure into a client-safe error. The secret values
   * an `rpc:` call sends are removed from its answer and its error (`findCallSecrets`), and so are
   * the credentials its method's answer holds under ordinary keys (`removeAnswerSecrets`).
   */
  private async callBackend(call: PolicyCall, decision: PolicyAllowed): Promise<FinishedExecution> {
    const secrets = findCallSecrets(call.operation.name, call.args);
    try {
      const backend = await this.options.router.route(call.target, call.operation);
      const result = await backend.call({
        target: call.target,
        operation: call.operation,
        args: call.args,
        options: call.options,
      });
      const answer = withoutAnswerSecrets(call, result);
      return { status: "succeeded", decision, result: withoutSecretsInResult(answer, secrets) };
    } catch (error) {
      const backendError = withoutSecretsInError(toBackendError(error, call), secrets);
      return { status: "failed", decision, error: backendError };
    }
  }

  /** Records the decision; false when the sink could not record it. */
  private async recordDecision(
    audited: AuditedCall,
    decision: PolicyDecision,
    call: PolicyCall,
  ): Promise<boolean> {
    try {
      await this.options.audit.record(this.decisionEvent(audited, decision, call.args));
      return true;
    } catch {
      return false;
    }
  }

  /** The decision event for a call, with its arguments when they are known. */
  private decisionEvent(
    audited: AuditedCall,
    decision: PolicyDecision,
    args: BackendArgs | undefined,
  ): AuditEvent {
    const event = { kind: "decision", time: this.clock(), call: audited, decision } as const;
    return args === undefined ? event : { ...event, args: auditedArgs(args) };
  }

  /**
   * Builds and records an event, ignoring any failure: the call's result stands, and the sink
   * logs its own failures.
   */
  private async recordQuietly(buildEvent: () => AuditEvent): Promise<void> {
    try {
      await this.options.audit.record(buildEvent());
    } catch {
      // Nothing more to do: an outcome that cannot be recorded never changes the result.
    }
  }

  /** The outcome event for a finished call, or for one that failed before a decision. */
  private outcomeEvent(
    audited: AuditedCall,
    execution: FinishedExecution,
    durationMs: number,
  ): AuditEvent {
    return {
      kind: "outcome",
      time: this.clock(),
      call: audited,
      operationClass: execution.decision?.operationClass,
      outcome: execution.status,
      durationMs,
      ...(execution.status === "failed" ? { errorCode: execution.error.code } : {}),
    };
  }

  /** Who asked and for what: shared by every event of one call. */
  private describeCall(call: PolicyRequest): AuditedCall {
    return {
      callId: this.createCallId(),
      auth: call.auth,
      tool: call.tool,
      origin: call.origin,
      target: call.target.name,
      operation: call.operation,
    };
  }

  /** The last resort: an unexpected error before any decision. Recorded when possible. */
  private async failUnexpectedly(call: PolicyCall): Promise<PolicyExecution> {
    // Built without reading the call, because what broke may be the call itself.
    const failure = {
      status: "failed",
      error: new OrcaBackendError({ code: "internal" }),
    } as const;
    await this.recordQuietly(() => this.outcomeEvent(this.describeCall(call), failure, 0));
    return failure;
  }
}

/**
 * A malformed operation address, arguments of the wrong kind, a positional argument Orca would
 * read as a flag, or positional arguments that turn the operation into another known one stop a
 * call before the gate decides.
 */
function findInvalidCall(
  call: PolicyCall,
  lookup: ClassificationLookup,
): OrcaBackendError | undefined {
  if (!isValidOperationAddress(call.operation)) {
    return invalidArguments(call, INVALID_OPERATION_MESSAGE);
  }
  try {
    assertArgsMatchOperation(call);
  } catch (error) {
    return toBackendError(error, call);
  }
  if (hasFlagLikePositional(call.args)) {
    return invalidArguments(call, FLAG_LIKE_POSITIONAL_MESSAGE);
  }
  return findCommandPathExtension(call, lookup);
}

/**
 * Refuses positional arguments that extend the command path into a classified operation, so the
 * gate never decides on one operation while Orca runs another: `cli:auth` with `login` would run
 * the `self` command `auth login`. The caller can name that operation instead.
 *
 * Only classified paths are refused, because the checked-in table is not a list of every command.
 * At the pinned release that leaves no gap: the only commands that also have subcommands are
 * `pair`, `serve`, `bot chats` and `bot tools`, and every one of their subcommands is classified
 * (`self` under `pair` and `serve`; `bot chats open` is `write`; `bot tools add` is `exec`,
 * `bot tools connect` `admin` and `bot tools rm` `destructive`), so a positional that names one
 * is always refused.
 */
function findCommandPathExtension(
  call: PolicyCall,
  lookup: ClassificationLookup,
): OrcaBackendError | undefined {
  const [, ...longer] = listCommandPaths(call.operation, call.args);
  const known = longer.find((path) => lookup.lookup(path) !== undefined);
  if (known === undefined) {
    return undefined;
  }
  const operation = formatOperationAddress(known);
  return invalidArguments(
    call,
    `The positional arguments turn this operation into ${operation}; call ${operation} instead.`,
  );
}

/** An `invalid_arguments` error raised by the gate itself. */
function invalidArguments(call: PolicyCall, message: string): OrcaBackendError {
  return new OrcaBackendError({ code: "invalid_arguments", message, target: call.target.name });
}

/** What the audit record holds in place of each `rpc:` parameter's value. */
export const RPC_VALUE_NOT_RECORDED = "(not recorded)";

/**
 * The arguments as the audit record holds them. A CLI call's are kept (the audit log redacts them
 * at the strict level); an `rpc:` call's are reduced to its top-level parameter names, because a
 * parameter's value can be a secret no redactor knows.
 */
function auditedArgs(args: BackendArgs): BackendArgs {
  if (args.kind !== "rpc" || args.params === undefined) {
    return args;
  }
  const names = Object.keys(args.params).map((name) => [name, RPC_VALUE_NOT_RECORDED]);
  return { kind: "rpc", params: Object.fromEntries(names) };
}

/** A runtime method's result with the credentials its answer holds under ordinary keys removed. */
function withoutAnswerSecrets(call: PolicyCall, result: BackendResult): BackendResult {
  return call.operation.surface === "rpc"
    ? { ...result, data: removeAnswerSecrets(call.operation.name, result.data) }
    : result;
}

/** A result with one call's secret values removed from its data. */
function withoutSecretsInResult(result: BackendResult, secrets: readonly string[]): BackendResult {
  return secrets.length === 0
    ? result
    : { ...result, data: redactLiteralValuesIn(result.data, secrets) };
}

/** An error with one call's secret values removed from its message and Orca's data. */
function withoutSecretsInError(
  error: OrcaBackendError,
  secrets: readonly string[],
): OrcaBackendError {
  if (secrets.length === 0) {
    return error;
  }
  const orcaData = redactLiteralValuesIn(error.orcaData, secrets) as ReadonlyJsonValue | undefined;
  return new OrcaBackendError({
    code: error.code,
    message: redactLiteralValues(error.message, secrets),
    target: error.target,
    operation: error.operation,
    orcaCode: error.orcaCode,
    ...(orcaData === undefined ? {} : { orcaData }),
    retryable: error.retryable,
  });
}

/** Keeps a backend's own error; anything else becomes a client-safe `internal` error. */
function toBackendError(error: unknown, call: PolicyCall): OrcaBackendError {
  return isOrcaBackendError(error) ? error : internalError(call);
}

/** An `internal` error with the standard message. The cause is dropped: it may hold secrets. */
function internalError(call: PolicyCall): OrcaBackendError {
  return new OrcaBackendError({ code: "internal", target: call.target.name });
}

/** The refusal for an allowed call whose decision could not be recorded. */
function auditUnavailableError(call: PolicyCall): OrcaBackendError {
  return new OrcaBackendError({
    code: "internal",
    message: AUDIT_UNAVAILABLE_MESSAGE,
    target: call.target.name,
    operation: call.operation,
  });
}
