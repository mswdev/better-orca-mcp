import { randomUUID } from "node:crypto";
import { AnswerBudget } from "../../backend/_shared/answer-budget.js";
import { isAnswerCancelledError } from "../../backend/_shared/answer-limits.js";
import type { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import type {
  BackendResult,
  BackendRouter,
  BackendSubscription,
  BackendSubscriptionEvent,
} from "../../backend/backend.js";
import { SurfaceBackendRouter } from "../../backend/backend-router.js";
import {
  isOrcaBackendError,
  OrcaBackendError,
  type ReadonlyJsonValue,
} from "../../backend/errors.js";
import { isRuntimeChangedNotice } from "../../backend/native/backend/native-subscription.js";
import type { OrcaAccess } from "../../backend/orca-access.js";
import type { BackendArgs, RpcArgs } from "../../backend/request.js";
import { assertArgsMatchOperation } from "../../backend/request.js";
import { maskSecretArguments } from "../../catalog/arguments/secret-arguments.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { getClassificationLookup } from "../../catalog/classification-lookup.js";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import {
  formatOperationAddress,
  isOperationSurface,
  isValidOperationAddress,
  type OperationAddress,
} from "../../catalog/operation.js";
import { REDACTED, redactLiteralValues, redactLiteralValuesIn } from "../../redaction.js";
import { AnswerPageStore, type RemainderFacts } from "../answer-pages.js";
import type {
  AuditEvent,
  AuditedCall,
  AuditSink,
  AuditSubscriptionEvent,
  SubscriptionEnding,
} from "../audit-event.js";
import type { AuthContext } from "../auth-context.js";
import {
  AUDIT_UNAVAILABLE_MESSAGE,
  AuditUnavailableError,
  type PageReadQuery,
  type PageReadResult,
  type PolicyAllowed,
  type PolicyCall,
  type PolicyDecision,
  type PolicyExecution,
  type PolicyGate,
  type PolicyQuery,
  type PolicyRequest,
  SERVER_PRINCIPAL_ID,
  SERVER_STREAMS,
  type ServerSubscriptionOpening,
  type ServerSubscriptionRequest,
  type StreamReadQuery,
  type StreamReadRecord,
} from "../gate.js";
import { PageReads } from "../page-reads.js";
import {
  type AuthorizeDependencies,
  authorize,
  decidePageRead,
  listDenyPaths,
} from "./authorize.js";
import { findFoldedCommand, hasFlagLikePositional, listCommandPaths } from "./command-paths.js";
import type { PolicyConfig } from "./policy-config.js";
import {
  exceedsCallSecretLimits,
  findCallSecrets,
  MAX_CALL_SECRET_CHARACTERS,
  MAX_CALL_SECRETS,
  removeAnswerSecrets,
} from "./rpc-check.js";
import { nestsDeeperThan } from "./rpc-parameter-walk.js";

/** The client-safe message for an operation address that is not well formed. */
export const INVALID_OPERATION_MESSAGE = "The operation address is not valid.";

/** The name the audit log records for an operation address that is not well formed. */
export const MALFORMED_OPERATION_NAME = "[malformed]";

/** The surface recorded for an address whose surface is neither `cli` nor `rpc`. */
const FALLBACK_SURFACE = "cli";

/**
 * The client-safe message for an operation name that folds positionals into a command. It names
 * the command from the catalog and quotes nothing else of the caller's words.
 *
 * @param command - The canonical command, from the catalog.
 * @returns The message.
 * @example foldedNameMessage("search") // "The operation name has words after the command cli:search; ..."
 */
export function foldedNameMessage(command: string): string {
  const operation = `cli:${command}`;
  return `The operation name has words after the command ${operation}; call ${operation} and pass those words as positional arguments.`;
}

/** The client-safe message for a call that sends more secret values than the gate removes. */
export const CALL_SECRETS_MESSAGE = `The call sends more secret values than this server removes from an answer: at most ${MAX_CALL_SECRETS}, of at most ${MAX_CALL_SECRET_CHARACTERS} characters in all. Send fewer.`;

/** The client-safe message for a positional argument Orca would read as a flag. */
export const FLAG_LIKE_POSITIONAL_MESSAGE =
  'A positional argument may not start with "--", because Orca would read it as a flag; pass flags as flags.';

/**
 * The server's own principal, which its subscriptions are authorized as: the `observe` tier,
 * whatever its clients' tiers, so only a `read` stream ever opens. Its scheme is never recorded:
 * a subscription's audit record names the server as its client.
 */
export const SERVER_PRINCIPAL: AuthContext = {
  scheme: "none",
  clientId: SERVER_PRINCIPAL_ID,
  tier: "observe",
};

/** The name a server subscription's decision is made under, in place of a tool's. */
export const SERVER_SUBSCRIPTION_TOOL = "live-events";

/** Everything the gate needs, injected so tests can pass hand-written fakes. */
export interface PolicyGateOptions extends AuthorizeDependencies {
  /** Picks the backend for each allowed call. */
  readonly router: BackendRouter;
  /** The server's queue of answer steps: the one its backends were built with. */
  readonly turns: AnswerTurns;
  /** Receives one event per decision and per finished call. */
  readonly audit: AuditSink;
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly clock?: () => number;
  /** A fresh id for each call; `randomUUID` by default. */
  readonly createCallId?: () => string;
  /**
   * Where the rest of a long answer is kept for the client that asked; a store on a budget of
   * its own by default. The server's gate keeps it on the server's one answer budget.
   */
  readonly pages?: AnswerPageStore;
}

/** What the server's one gate is built from. */
export interface ServerGateParts {
  /** The operator's policy. */
  readonly config: PolicyConfig;
  /** Both backends, and the queue of answer steps they were built with. */
  readonly access: OrcaAccess;
  /** Where decisions and outcomes are recorded. */
  readonly audit: AuditSink;
}

/**
 * The server's one policy gate: it classifies by the catalog, decides by the operator's policy,
 * routes `cli:` operations to the CLI backend and `rpc:` ones to the native backend, audits each,
 * and hands its callers the queue of answer steps the backends were built with, so the gate's own
 * steps take their turns in the same queue.
 *
 * @param parts - Policy, Orca access and audit sink.
 * @returns The gate.
 */
export function createServerGate(parts: ServerGateParts): AuditedPolicyGate {
  const { config, access, audit } = parts;
  return new AuditedPolicyGate({
    lookup: getClassificationLookup(),
    config,
    router: new SurfaceBackendRouter({ cli: access.backend, rpc: access.native }),
    turns: access.turns,
    audit,
    pages: new AnswerPageStore({ budget: access.answerBudget }),
  });
}

/** Every execution except a denial: a call that ran, or one that failed. */
type FinishedExecution = Exclude<PolicyExecution, { readonly status: "denied" }>;

/** One server subscription as the gate audits it, and as the backend is asked for it. */
interface SubscriptionScope {
  readonly request: ServerSubscriptionRequest;
  readonly policyRequest: PolicyRequest & { readonly args: RpcArgs };
  readonly subscriptionId: string;
}

/** What the record of a step after the decision adds. */
type SubscriptionStep = Pick<AuditSubscriptionEvent, "phase" | "endedBy" | "errorCode">;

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
  /** {@inheritDoc PolicyGate.turns} */
  readonly turns: AnswerTurns;
  private readonly clock: () => number;
  private readonly createCallId: () => string;
  private readonly pageReads: PageReads;

  /**
   * @param options - Classification lookup, policy settings, router, the server's answer turns,
   *   audit sink, clock, id source and the store of long answers' remainders.
   */
  constructor(private readonly options: PolicyGateOptions) {
    this.turns = options.turns;
    this.clock = options.clock ?? Date.now;
    this.createCallId = options.createCallId ?? randomUUID;
    this.pageReads = new PageReads({
      store: options.pages ?? new AnswerPageStore({ budget: new AnswerBudget() }),
      turns: options.turns,
      audit: options.audit,
      clock: this.clock,
      createId: this.createCallId,
      decide: (reader, facts) => decidePageRead({ ...reader, ...facts }, this.options.config),
    });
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

  /**
   * Opens one stream of the fixed table for the server's own journal. Never rejects.
   *
   * @param request - The stream's name, a target, the transport and the event sink.
   * @returns `opened`, `refused` or `failed`.
   */
  async openServerSubscription(
    request: ServerSubscriptionRequest,
  ): Promise<ServerSubscriptionOpening> {
    const scope = this.describeSubscription(request);
    try {
      return await this.openDecided(
        scope,
        await authorize(scope.policyRequest, this.options, "stream"),
      );
    } catch {
      // Built without reading the request, because what broke may be the request itself.
      const error = new OrcaBackendError({ code: "internal" });
      await this.recordQuietly(() =>
        this.subscriptionStep(scope, { phase: "failed", errorCode: error.code }),
      );
      return { status: "failed", error };
    }
  }

  /**
   * Decides whether a caller may read one stream's events from the journal. Calls no backend.
   *
   * @param query - Caller, transport, origin, target and stream.
   * @returns The decision; a denial is recorded.
   */
  async authorizeStreamRead(query: StreamReadQuery): Promise<PolicyDecision> {
    const request = streamPolicyRequest(query, query.auth);
    const decision = await authorize(request, this.options, "stream");
    if (!decision.allowed) {
      const audited = this.describeCall(request);
      await this.recordQuietly(() => this.decisionEvent(audited, decision, request.args));
    }
    return decision;
  }

  /**
   * Records one allowed read of the journal, before the read returns anything.
   *
   * @param record - Who read, and how many events each target and stream gave.
   * @throws AuditUnavailableError when the audit log cannot record it, so the read returns nothing.
   */
  async recordStreamRead(record: StreamReadRecord): Promise<void> {
    const event: AuditEvent = {
      kind: "stream_read",
      time: this.clock(),
      readId: this.createCallId(),
      auth: record.auth,
      tool: record.tool,
      origin: record.origin,
      reads: record.reads,
    };
    try {
      await this.options.audit.record(event);
    } catch {
      throw new AuditUnavailableError();
    }
  }

  /**
   * Reads the next page of a long answer kept for the caller. See `PolicyGate.readPage`.
   *
   * @param query - The reader, the target and operation it names, the cursor and the page size.
   * @returns The page, `unknown`, `denied` or `failed`. Never rejects.
   */
  async readPage(query: PageReadQuery): Promise<PageReadResult> {
    return this.pageReads.read(query);
  }

  /** Records the decision on a subscription, then dials it when allowed and recorded. */
  private async openDecided(
    scope: SubscriptionScope,
    decision: PolicyDecision,
  ): Promise<ServerSubscriptionOpening> {
    if (!decision.allowed) {
      await this.recordQuietly(() => this.subscriptionDecision(scope, "refused", decision));
      return { status: "refused", decision };
    }
    try {
      await this.options.audit.record(this.subscriptionDecision(scope, "opening", decision));
    } catch {
      const message = AUDIT_UNAVAILABLE_MESSAGE;
      const error = new OrcaBackendError({
        code: "internal",
        message,
        target: scope.request.target.name,
      });
      return { status: "failed", error };
    }
    return this.subscribeAllowed(scope);
  }

  /**
   * Routes and subscribes. The subscription's end is recorded once, whichever comes first: Orca
   * ending it, its failure, or this server closing it. The `opening` record was written before
   * the dial, so it always comes first.
   */
  private async subscribeAllowed(scope: SubscriptionScope): Promise<ServerSubscriptionOpening> {
    const recordEnd = this.endRecorder(scope);
    const { request, policyRequest } = scope;
    try {
      const backend = await this.options.router.route(request.target, policyRequest.operation);
      if (backend.subscribe === undefined) {
        throw new OrcaBackendError({ code: "not_supported", target: request.target.name });
      }
      const onEvent = auditedEvents(scope, recordEnd);
      const backendRequest = {
        target: request.target,
        operation: policyRequest.operation,
        args: policyRequest.args,
      };
      const subscription = await backend.subscribe(backendRequest, onEvent);
      return { status: "opened", subscription: closingRecorded(subscription, recordEnd) };
    } catch (error) {
      const backendError = toSubscriptionError(error, request);
      recordEnd({ phase: "failed", errorCode: backendError.code });
      return { status: "failed", error: backendError };
    }
  }

  /** Records a subscription's last step once; later calls do nothing. */
  private endRecorder(scope: SubscriptionScope): (step: SubscriptionStep) => void {
    let isRecorded = false;
    return (step) => {
      if (isRecorded) {
        return;
      }
      isRecorded = true;
      void this.recordQuietly(() => this.subscriptionStep(scope, step));
    };
  }

  /** The decision record of a subscription: `opening` when allowed, `refused` when not. */
  private subscriptionDecision(
    scope: SubscriptionScope,
    phase: "opening" | "refused",
    decision: PolicyDecision,
  ): AuditSubscriptionEvent {
    return { ...this.subscriptionStep(scope, { phase }), decision };
  }

  /** A record of one step of a subscription. */
  private subscriptionStep(
    scope: SubscriptionScope,
    step: SubscriptionStep,
  ): AuditSubscriptionEvent {
    return {
      kind: "subscription",
      time: this.clock(),
      subscriptionId: scope.subscriptionId,
      target: scope.request.target.name,
      operation: scope.policyRequest.operation,
      ...step,
    };
  }

  /** The subscription as the gate decides on it: the server's principal, the table's stream. */
  private describeSubscription(request: ServerSubscriptionRequest): SubscriptionScope {
    const policyRequest = streamPolicyRequest(
      {
        stream: request.stream,
        mode: request.mode,
        tool: SERVER_SUBSCRIPTION_TOOL,
        origin: "server",
        target: request.target,
      },
      SERVER_PRINCIPAL,
    );
    return { request, policyRequest, subscriptionId: this.createCallId() };
  }

  /** Every step of one call, in order. */
  private async executeChecked(call: PolicyCall, audited: AuditedCall): Promise<PolicyExecution> {
    const invalid = findInvalidCall(call, this.options);
    if (invalid !== undefined) {
      const failure = { status: "failed", error: invalid } as const;
      const record = withMalformedNameWithheld(call, audited);
      await this.recordQuietly(() => this.outcomeEvent(record, failure, 0));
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
    if (execution.status !== "succeeded") {
      return execution;
    }
    const facts = this.remainderFacts(call, audited, execution);
    const keepRemainder = this.pageReads.keeperFor(call.auth, facts, call.options.answerRun);
    return keepRemainder === undefined ? execution : { ...execution, keepRemainder };
  }

  /**
   * What a later page read of this call's answer is decided on. It holds no argument value: the
   * deny patterns are matched against the command paths the call could run, computed now.
   */
  private remainderFacts(
    call: PolicyCall,
    audited: AuditedCall,
    execution: Extract<PolicyExecution, { readonly status: "succeeded" }>,
  ): RemainderFacts {
    return {
      target: call.target.name,
      operation: call.operation,
      operationClass: execution.decision.operationClass,
      confirmedByHuman: execution.decision.confirmedByHuman,
      backend: execution.result.meta.backend,
      commandPaths: listDenyPaths(call, this.options.catalog ?? getCliCatalog()),
      callId: audited.callId,
    };
  }

  /**
   * Routes and runs the call, turning every failure into a client-safe error. The secret values
   * a call sends (an `rpc:` call's secret parameters, a `cli:` call's secret flags) are removed from
   * its answer and its error (`findCallSecrets`), and so are the credentials a method's answer
   * holds under ordinary keys (`removeAnswerSecrets`). Removing
   * sent values walks every string of the answer, or of the error, so it waits for the call's turn
   * (`options.answerRun`); removing the method's credentials copies only along fixed paths.
   */
  private async callBackend(call: PolicyCall, decision: PolicyAllowed): Promise<FinishedExecution> {
    const secrets = findCallSecrets(call.operation, call.args);
    try {
      const backend = await this.options.router.route(call.target, call.operation);
      const result = await backend.call({
        target: call.target,
        operation: call.operation,
        args: call.args,
        options: call.options,
      });
      const answer = withoutAnswerSecrets(call, result);
      if (secrets.length > 0) {
        // A walk of every string of the answer: a step of its own, in the call's turn.
        await call.options.answerRun.turn("call-secrets");
      }
      return { status: "succeeded", decision, result: withoutSecretsInResult(answer, secrets) };
    } catch (error) {
      return { status: "failed", decision, error: await errorWithoutSecrets(call, error, secrets) };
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
    return args === undefined ? event : { ...event, args: auditedArgs(audited.operation, args) };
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
 * The request the gate decides a stream on: the stream's address and exact parameters from the
 * fixed table, and nothing else from the query, so a field the type leaves out (a confirm
 * function, a class limit) cannot ride along.
 */
function streamPolicyRequest(
  query: Omit<StreamReadQuery, "auth">,
  auth: AuthContext,
): PolicyRequest & { readonly args: RpcArgs } {
  const { operation, params } = SERVER_STREAMS[query.stream];
  return {
    auth,
    mode: query.mode,
    tool: query.tool,
    origin: query.origin,
    target: query.target,
    operation,
    args: { kind: "rpc", params },
  };
}

/**
 * The event sink the backend is given: passes each event on, with the credentials the method's
 * answer holds under ordinary keys removed and the backend's runtime notice turned into a
 * `runtime_changed` event, and records the end on a final event.
 */
function auditedEvents(
  scope: SubscriptionScope,
  recordEnd: (step: SubscriptionStep) => void,
): (event: BackendSubscriptionEvent) => void {
  const method = scope.policyRequest.operation.name;
  return (event) => {
    if (event.type === "data" && isRuntimeChangedNotice(event.data)) {
      scope.request.onEvent({ type: "runtime_changed" });
      return;
    }
    if (event.type === "data") {
      scope.request.onEvent({ type: "data", data: removeAnswerSecrets(method, event.data) });
      return;
    }
    recordEnd(endStep(event));
    scope.request.onEvent(event);
  };
}

/** The record of a final event: Orca ended the stream, or it failed. */
function endStep(event: Exclude<BackendSubscriptionEvent, { type: "data" }>): SubscriptionStep {
  const endedBy: SubscriptionEnding = event.type === "end" ? "orca_ended" : "failed";
  const errorCode = event.type === "error" ? event.error.code : undefined;
  return { phase: "ended", endedBy, ...(errorCode === undefined ? {} : { errorCode }) };
}

/** The handle the caller is given: closing it also records the end, unless it already ended. */
function closingRecorded(
  subscription: BackendSubscription,
  recordEnd: (step: SubscriptionStep) => void,
): BackendSubscription {
  return {
    close: async () => {
      await subscription.close();
      recordEnd({ phase: "ended", endedBy: "closed" });
    },
  };
}

/** Keeps a backend's own error; anything else becomes a client-safe `internal` error. */
function toSubscriptionError(error: unknown, request: ServerSubscriptionRequest): OrcaBackendError {
  return isOrcaBackendError(error)
    ? error
    : new OrcaBackendError({ code: "internal", target: request.target.name });
}

/**
 * A malformed operation address, arguments of the wrong kind, a positional argument Orca would
 * read as a flag, an operation name that folds positionals into a command, positional arguments
 * that turn the operation into another known one, or more secret values than the gate removes
 * stop a call before the gate decides.
 */
function findInvalidCall(
  call: PolicyCall,
  sources: Pick<AuthorizeDependencies, "lookup" | "catalog">,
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
  return (
    findFoldedName(call, sources) ??
    findCommandPathExtension(call, sources.lookup) ??
    findExcessSecrets(call)
  );
}

/**
 * Refuses a call that sends more secret values, or longer ones in all, than the gate removes from
 * its answer and errors (`exceedsCallSecretLimits`), before anything is sent. Parameters that nest
 * deeper than the gate checks are left to `authorize`, which refuses them in every tier, so the
 * walk never goes deeper than that. The answer's removal finds the same values again, from the
 * same arguments, once the call is allowed.
 */
function findExcessSecrets(call: PolicyCall): OrcaBackendError | undefined {
  if (call.args?.kind === "rpc" && nestsDeeperThan(call.args.params)) {
    return undefined;
  }
  const secrets = findCallSecrets(call.operation, call.args);
  return exceedsCallSecretLimits(secrets)
    ? invalidArguments(call, CALL_SECRETS_MESSAGE)
    : undefined;
}

/**
 * The record of a call refused before the decision. An address that is not well formed is recorded
 * by its surface and {@link MALFORMED_OPERATION_NAME}, none of the caller's words: the gate never
 * read it as an operation, and the strict level would keep a value in it that no credential word
 * marks (`cli:account add --answer=…`). The run tools and `orca.run` refuse such an address before
 * the gate, so only a caller of the gate that skips parsing reaches this.
 */
function withMalformedNameWithheld(call: PolicyCall, audited: AuditedCall): AuditedCall {
  if (isValidOperationAddress(call.operation)) {
    return audited;
  }
  const surface = isOperationSurface(call.operation.surface)
    ? call.operation.surface
    : FALLBACK_SURFACE;
  return { ...audited, operation: { surface, name: MALFORMED_OPERATION_NAME } };
}

/**
 * Refuses an operation name that is not a command but of which a proper prefix is one
 * (`cli:search flaky`): Orca would run that command with the name's other words as positionals,
 * so the gate would decide on one name while Orca runs another. The caller names the command and
 * passes the words as positionals instead. A name no prefix of which is a command is left to the
 * tier matrix, where it is unclassified and needs the `full` tier.
 */
function findFoldedName(
  call: PolicyCall,
  sources: Pick<AuthorizeDependencies, "catalog">,
): OrcaBackendError | undefined {
  const folded = findFoldedCommand(call.operation, sources.catalog ?? getCliCatalog());
  return folded === undefined
    ? undefined
    : invalidArguments(call, foldedNameMessage(folded.command.name));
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
 * The arguments as the audit record holds them. A CLI call's are kept, with the secret part of
 * every value of a flag the catalog marks secret replaced by the redaction marker, read as Orca's
 * parser reads them (`maskSecretArguments`); the audit log redacts the rest at the strict level.
 * An `rpc:` call's are reduced to its top-level parameter names, because a parameter's value can
 * be a secret no redactor knows.
 */
function auditedArgs(operation: OperationAddress, args: BackendArgs): BackendArgs {
  if (args.kind === "cli") {
    return maskSecretArguments({ command: operation.name, args }, REDACTED);
  }
  if (args.params === undefined) {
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

/**
 * A failed call's error with the call's secret values removed. The removal reads every string of
 * the error, which can be as long as an answer, so it waits for the call's `call-secrets` turn
 * first, as an answer's removal does. A call cancelled while it waits gets its error with only
 * what this server wrote: its code, target, operation and whether it may be retried, and none of
 * Orca's text, which was never read for the secrets. The cancellation of a call Orca answered
 * (`AnswerCancelledError`) is this server's own sentence and passes as it is.
 */
async function errorWithoutSecrets(
  call: PolicyCall,
  error: unknown,
  secrets: readonly string[],
): Promise<OrcaBackendError> {
  const backendError = toBackendError(error, call);
  if (secrets.length === 0 || isAnswerCancelledError(backendError)) {
    return backendError;
  }
  try {
    await call.options.answerRun.turn("call-secrets");
  } catch {
    return withoutOrcaText(backendError);
  }
  return withoutSecretsInError(backendError, secrets);
}

/** An error with only what this server wrote of it: no message of its own, nothing of Orca's. */
function withoutOrcaText(error: OrcaBackendError): OrcaBackendError {
  return new OrcaBackendError({
    code: error.code,
    target: error.target,
    operation: error.operation,
    retryable: error.retryable,
    ...(error.serverNeverStarted === true ? { serverNeverStarted: true } : {}),
  });
}

/**
 * An error with one call's secret values removed from its message, Orca's message and Orca's data.
 * The error is rebuilt from a fixed list of fields on purpose: a field added to
 * `OrcaBackendError` later is dropped here until someone adds it to this list, with its secrets
 * removed, so it can never pass this function unredacted.
 */
function withoutSecretsInError(
  error: OrcaBackendError,
  secrets: readonly string[],
): OrcaBackendError {
  const orcaData = redactLiteralValuesIn(error.orcaData, secrets) as ReadonlyJsonValue | undefined;
  const orcaMessage =
    error.orcaMessage === undefined ? undefined : redactLiteralValues(error.orcaMessage, secrets);
  return new OrcaBackendError({
    code: error.code,
    message: redactLiteralValues(error.message, secrets),
    target: error.target,
    operation: error.operation,
    orcaCode: error.orcaCode,
    ...(orcaMessage === undefined ? {} : { orcaMessage }),
    ...(orcaData === undefined ? {} : { orcaData }),
    retryable: error.retryable,
    ...(error.serverNeverStarted === true ? { serverNeverStarted: true } : {}),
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
