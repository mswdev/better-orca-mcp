import type { OperationAddress, OperationClass } from "../catalog/operation.js";
import type { TargetName } from "../fleet/target.js";

/** What the human in the client is asked to confirm: one operation on one target. */
export interface ConfirmationPrompt {
  /** Where the operation would run. */
  readonly target: TargetName;
  /** The operation. */
  readonly operation: OperationAddress;
  /** Its class (`destructive` in the `full-confirm` tier). */
  readonly operationClass: OperationClass;
  /** One line describing what will happen, for example `Remove worktree feature-x`. */
  readonly summary: string;
}

/**
 * The answer to a confirmation prompt.
 * - `confirmed`: the human approved.
 * - `declined`: the human refused or cancelled.
 * - `unavailable`: the client cannot show a prompt (no elicitation support).
 * - `pending`: the prompt has been sent and the answer arrives on a retry of the same call.
 *   On MCP `2026-07-28` a tool asks by returning `input_required`; the client answers and calls
 *   the tool again. The confirm function keeps that `input_required` result for the tool to
 *   return, and the gate denies this attempt with reason `confirmation_pending`.
 */
export type ConfirmationOutcome = "confirmed" | "declined" | "unavailable" | "pending";

/**
 * Asks the human in the client to confirm one destructive operation, through MCP elicitation
 * (`input_required` on `2026-07-28`, `elicitation/create` for 2025-era clients).
 *
 * Only an answer from the human counts. A tool argument such as `confirm: true` is never a
 * confirmation, because an autonomous agent can supply it.
 *
 * @param prompt - What to ask about.
 * @returns The outcome; never throws for a refusal or a client that cannot prompt.
 */
export type ConfirmFn = (prompt: ConfirmationPrompt) => Promise<ConfirmationOutcome>;
