import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { formatOperationAddress } from "../../catalog/operation.js";
import {
  AgentNotFoundError,
  InvalidAgentReferenceError,
} from "../../policy/access/agents/agent-resolution.js";
import type { GatedFailureCode, GatedRefusal } from "../../policy/access/gated-call.js";
import { CursorError } from "../../policy/access/item-pages.js";
import { TargetListingError, UnknownTargetError } from "../../policy/access/target-resolution.js";
import { POLICY_DENIAL_REASONS, type PolicyDenialReason } from "../../policy/gate.js";
import { redactText } from "../../redaction.js";
import { boundText } from "./untrusted-text.js";

/**
 * The one error shape every tool returns, with `isError: true`. A tool reports a failure by
 * throwing a {@link ToolError} (or letting a typed plumbing error through); `defineTool` turns it
 * into this shape, and any other exception into `internal` with a correlation id.
 */

/**
 * Every error code a tool reports:
 * - `policy_denied`: the policy gate refused the call (`reason` says why);
 * - `unknown_target`: no target this client may use has that name;
 * - `agent_not_found`: no agent on the target has the reference the client sent;
 * - `agent_not_live`: the agent's terminal is not reported as hosting a live agent, so nothing
 *   is sent or typed into it;
 * - `agent_not_waiting`: the agent is not waiting on a question or a permission prompt;
 * - `prompt_not_reported`: the agent waits for a person, but Orca does not say for what;
 * - `input_refused`: Orca refused terminal input without an error, and wrote nothing;
 * - `repository_not_found`, `worktree_not_found`: the target has no such repository or worktree;
 * - `worktree_exists`: the repository already has a worktree with that name;
 * - `agent_not_installed`: the agent CLI is not installed on the target;
 * - `model_not_available`: the agent offers no such model, or the model no such effort;
 * - `invalid_arguments`: the arguments break the tool's rules;
 * - `unexpected_answer`: Orca answered in a form this server does not read;
 * - every `OrcaBackendError` code (`target_unreachable`, `timeout`, `orca_error`, ...), and
 *   `internal` for anything unexpected.
 */
export type ToolErrorCode =
  | "policy_denied"
  | "unknown_target"
  | "agent_not_found"
  | "agent_not_live"
  | "agent_not_waiting"
  | "prompt_not_reported"
  | "input_refused"
  | "repository_not_found"
  | "worktree_not_found"
  | "worktree_exists"
  | "agent_not_installed"
  | "model_not_available"
  | GatedFailureCode;

/**
 * What a failed action did, for a tool that sends, types or starts something:
 * - `none`: nothing was sent, typed or started (refused before the call, or Orca refused it);
 * - `unknown`: the call may have taken effect (it timed out, the connection was lost, or Orca
 *   could not tell): check before you retry, or it may happen twice;
 * - `partial`: part of it happened; the message says which part.
 */
export const ACTION_EFFECTS = ["none", "unknown", "partial"] as const;

/** One of {@link ACTION_EFFECTS}. */
export type ActionEffect = (typeof ACTION_EFFECTS)[number];

/** What a tool error tells the client. Every field is client-safe: no stack, no raw output. */
export interface ToolErrorDetails {
  readonly code: ToolErrorCode;
  /** One or two sentences for the client. */
  readonly message: string;
  /** The target the failure concerns, when there is one. */
  readonly target?: string;
  /** The Orca operation the failure concerns, for example `cli:worktree ps`. */
  readonly operation?: string;
  /** Why the policy gate refused, for `policy_denied`. */
  readonly reason?: PolicyDenialReason;
  /** Orca's own error code, when Orca refused the call. */
  readonly orcaCode?: string;
  /** Whether calling again unchanged may succeed. */
  readonly retryable?: boolean;
  /** For `internal`: quote it to the operator, who finds the cause in the server's log. */
  readonly correlationId?: string;
  /** For a tool that acts: what the failed action did. */
  readonly effect?: ActionEffect;
}

/** {@link ToolErrorDetails} as a schema, for output schemas that report a failure per target. */
export const ToolErrorDetailsSchema = z.object({
  code: z.string(),
  message: z.string(),
  target: z.string().optional(),
  operation: z.string().optional(),
  reason: z.enum(POLICY_DENIAL_REASONS).optional(),
  orcaCode: z.string().optional(),
  retryable: z.boolean().optional(),
  correlationId: z.string().optional(),
  effect: z.enum(ACTION_EFFECTS).optional(),
});

/**
 * The longest error message a tool returns, in characters. Messages can quote Orca (already
 * redacted and cut by the backend) or what the client sent, so every one is bounded.
 */
export const MAX_ERROR_MESSAGE_LENGTH = 512;

/**
 * An error message as a tool returns it: strictly redacted, without control characters, and at
 * most {@link MAX_ERROR_MESSAGE_LENGTH} characters.
 *
 * @param message - The message.
 * @returns The message, safe and bounded.
 */
export function toErrorMessage(message: string): string {
  return boundText(redactText(message), MAX_ERROR_MESSAGE_LENGTH);
}

/** A failure a tool reports to its client. */
export class ToolError extends Error {
  /** The client-safe error, its message bounded by {@link toErrorMessage}. */
  readonly details: ToolErrorDetails;

  /**
   * @param details - The client-safe error.
   */
  constructor(details: ToolErrorDetails) {
    const message = toErrorMessage(details.message);
    super(message);
    this.name = "ToolError";
    this.details = { ...details, message };
  }
}

/** The message for a denial that concerns the target: worded as an unknown target. */
const TARGET_NOT_ALLOWED_MESSAGE =
  "Unknown target. Call orca_targets for the targets available to this client.";

/**
 * The tool error for a gated call that did not succeed. A denial because the target is outside
 * the operator's allow-list is reported as an unknown target without its name, like every other
 * target this client may not use.
 *
 * @param refusal - A denied or failed gated outcome.
 * @returns The error to throw.
 */
export function toolErrorFromRefusal(refusal: GatedRefusal): ToolError {
  if (refusal.status === "denied") {
    if (refusal.reason === "target_not_allowed") {
      return new ToolError({ code: "unknown_target", message: TARGET_NOT_ALLOWED_MESSAGE });
    }
    const { target, reason, message } = refusal;
    const operation = formatOperationAddress(refusal.operation);
    return new ToolError({ code: "policy_denied", message, target, operation, reason });
  }
  const { failure, target } = refusal;
  return new ToolError({
    code: failure.code,
    message: failure.message,
    target,
    retryable: failure.retryable,
    ...(failure.operation === undefined
      ? {}
      : { operation: formatOperationAddress(failure.operation) }),
    ...(failure.orcaCode === undefined ? {} : { orcaCode: failure.orcaCode }),
  });
}

/**
 * The client-safe details of a failure a tool reports on purpose: a {@link ToolError}, or one of
 * the plumbing's typed errors (unknown target, unlistable targets, bad cursor, an agent reference
 * that is malformed or names no agent).
 *
 * @param error - Anything a tool handler threw.
 * @returns The details, or `undefined` for an unexpected error (reported as `internal`).
 */
export function describeExpectedFailure(error: unknown): ToolErrorDetails | undefined {
  if (error instanceof ToolError) {
    return error.details;
  }
  if (error instanceof UnknownTargetError) {
    return { code: "unknown_target", message: error.message };
  }
  if (error instanceof TargetListingError) {
    return { code: error.code, message: error.message, retryable: error.code !== "internal" };
  }
  if (error instanceof CursorError || error instanceof InvalidAgentReferenceError) {
    return { code: "invalid_arguments", message: error.message, retryable: false };
  }
  if (error instanceof AgentNotFoundError) {
    return { code: error.code, message: error.message, target: error.target, retryable: false };
  }
  return undefined;
}

/**
 * The tool result for an error: `isError: true` and the error as compact JSON text, its message
 * bounded by {@link toErrorMessage}. It carries no `structuredContent`, because that must match
 * the tool's output schema, which describes a success.
 *
 * @param details - The client-safe error.
 * @returns The result to send.
 * @example toolErrorResult({ code: "unknown_target", message: "Unknown target." })
 */
export function toolErrorResult(details: ToolErrorDetails): CallToolResult {
  const error = { ...details, message: toErrorMessage(details.message) };
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error }) }] };
}
