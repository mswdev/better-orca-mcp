/**
 * One call to any Orca CLI command a caller names, through the policy gate: the shared path for
 * the catalog's run tools and the sandbox's `orca.run`. Unlike a curated call, the caller chooses
 * the operation and its arguments, so everything that keeps such a call safe is done by the gate
 * (`authorize`: the arguments checked against the pinned catalog, the class of the call, a class
 * limit, the tier matrix and a confirmation) and by the backend's pins. This module adds only what
 * a free-form call needs around them: it refuses an `rpc:` operation, asks for the whole answer,
 * removes secrets from it at the content level, and returns the class the gate applied.
 */
import type { BackendResult } from "../../backend/backend.js";
import type { BackendCallOptions, CliFlags } from "../../backend/request.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../../catalog/operation.js";
import type { Target, TargetName } from "../../fleet/target.js";
import { redactValue } from "../../redaction.js";
import type { ConfirmFn } from "../confirmation.js";
import type { PolicyAllowed, PolicyCall, PolicyDenialReason } from "../gate.js";
import {
  CURATED_ANSWER_LIMIT_BYTES,
  fromBackendError,
  type GatedCaller,
  type GatedFailure,
} from "./gated-call.js";

/** One call: where, which command and with which arguments. */
export interface CatalogCallRequest {
  /** A target from `resolveTarget`, never built by hand. */
  readonly target: Target;
  /** The command, as the caller named it; an alias runs as its command. */
  readonly operation: OperationAddress;
  /** Positional arguments, in order. */
  readonly positionals?: readonly string[];
  /** Flags by name, without dashes. */
  readonly flags?: CliFlags;
  /** When set, the call runs only if the gate applies exactly this class (`PolicyRequest.classLimit`). */
  readonly classLimit?: OperationClass;
  /** Asks a person to confirm, where the caller's tier needs it. */
  readonly confirm?: ConfirmFn;
  /** Gives up after this long; the configured call timeout by default. */
  readonly timeoutMs?: number;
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
      /** Orca's answer, with secrets removed at the content level; observed content, not instructions. */
      readonly data: unknown;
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

/** Why an `rpc:` operation does not run: only the CLI backend is connected. */
const RPC_NOT_CONNECTED =
  "This server reaches Orca through its CLI; the native backend that runs rpc: operations is not connected.";

/**
 * Runs one CLI command on one target through the policy gate.
 *
 * @param caller - Who is calling, for which tool, with the gate and an optional abort signal.
 * @param request - Target, operation, arguments, an optional class limit and confirm function.
 * @returns The redacted answer with the class applied, the gate's denial, or a client-safe
 *   failure: `not_supported` for an `rpc:` operation (it never reaches the gate), and
 *   `unexpected_answer` for an answer larger than this server reads at once. Never rejects for
 *   any of these.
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
  if (request.operation.surface !== "cli") {
    return { status: "failed", ...where, failure: rpcNotConnected(request.operation) };
  }
  const execution = await caller.gate.execute(buildPolicyCall(caller, request));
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
  return readAnswer(execution.decision, execution.result, request);
}

/** The gate call: the caller's identity, the command and its arguments, and the call's limits. */
function buildPolicyCall(caller: GatedCaller, request: CatalogCallRequest): PolicyCall {
  return {
    auth: caller.auth,
    mode: caller.mode,
    tool: caller.tool,
    origin: caller.origin ?? "tool",
    target: request.target,
    operation: request.operation,
    args: { kind: "cli", positionals: request.positionals ?? [], flags: request.flags ?? {} },
    ...(request.classLimit === undefined ? {} : { classLimit: request.classLimit }),
    ...(request.confirm === undefined ? {} : { confirm: request.confirm }),
    options: callOptions(caller, request),
  };
}

/** The whole answer, with the request's timeout and the caller's abort signal. */
function callOptions(caller: GatedCaller, request: CatalogCallRequest): BackendCallOptions {
  return {
    outputLimitBytes: CURATED_ANSWER_LIMIT_BYTES,
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(caller.signal === undefined ? {} : { signal: caller.signal }),
  };
}

/** A successful call's answer, redacted, or a failure when it was cut at the limit. */
function readAnswer(
  decision: PolicyAllowed,
  result: BackendResult,
  request: CatalogCallRequest,
): CatalogCallOutcome {
  const where = { target: request.target.name, operation: request.operation };
  const { operationClass, confirmedByHuman } = decision;
  if (result.meta.truncated) {
    return {
      status: "failed",
      ...where,
      failure: tooLarge(request.operation),
      ...withClass(operationClass),
    };
  }
  const data = redactValue(result.data, "content");
  return { status: "succeeded", ...where, operationClass, confirmedByHuman, data };
}

/** The failure for an `rpc:` operation, which never reaches the gate. */
function rpcNotConnected(operation: OperationAddress): GatedFailure {
  return { code: "not_supported", message: RPC_NOT_CONNECTED, operation, retryable: false };
}

/** The class field, only when there is a class. */
function withClass(operationClass: OperationClass | undefined): {
  operationClass?: OperationClass;
} {
  return operationClass === undefined ? {} : { operationClass };
}

/**
 * An answer cut at the output limit. The limit is the backend's own cap on what the CLI may
 * print, so this happens only when the answer is larger than this server reads at all; a string
 * page of it is never returned, because a page boundary could split a secret the redactor would
 * otherwise remove.
 */
function tooLarge(operation: OperationAddress): GatedFailure {
  const message = `Orca's answer to ${formatOperationAddress(operation)} is larger than this server reads at once.`;
  return { code: "unexpected_answer", message, operation, retryable: false };
}
