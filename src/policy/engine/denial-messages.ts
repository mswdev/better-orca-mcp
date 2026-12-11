import type { PolicyDenialReason } from "../gate.js";
import type { Tier } from "../tier.js";
import { LOWEST_TIER_FOR_COLUMN, type MatrixColumn } from "./tier-matrix.js";

/** What a denial message may mention: the caller's own tier and the operation's column. */
export interface DenialContext {
  /** The caller's effective tier. */
  readonly tier: Tier;
  /** The operation's class, or `unclassified`. */
  readonly column: MatrixColumn;
}

/**
 * Client-safe explanations, one per denial reason. Each says what would let the call run. None
 * reveals the operator's deny patterns or the names of targets the caller may not use.
 */
const DENIAL_MESSAGES: Readonly<Record<PolicyDenialReason, (context: DenialContext) => string>> = {
  tier: (context) =>
    `This operation is classed "${context.column}" and needs the "${LOWEST_TIER_FOR_COLUMN[context.column]}" tier or higher; this client has the "${context.tier}" tier.`,
  self_over_http: () =>
    'This operation acts on the machine running this server, so it is never allowed over HTTP; only a stdio client in the "full" tier may run it.',
  unclassified: (context) =>
    `This operation has no class yet, so only the "full" tier may run it; this client has the "${context.tier}" tier.`,
  denied_by_pattern: () => "The operator has blocked this operation on this server.",
  target_not_allowed: () =>
    "The operator has not allowed this target on this server. Use one of the targets this server lists.",
  confirmation_declined: () => "The user declined to confirm this operation, so it did not run.",
  confirmation_unavailable: () =>
    'This operation needs a person to confirm it, and this client cannot show a confirmation prompt. A client that supports MCP elicitation, or the "full" tier, can run it.',
  confirmation_pending: () =>
    "This operation is waiting for the user to confirm it; the client retries the call with the answer.",
  sandbox_destructive: () =>
    'A script cannot run a destructive operation in the "full-confirm" tier. Call it through a tool so a person can confirm it, or use the "full" tier.',
};

/**
 * Explains a denial to the client.
 *
 * @param reason - Why the gate refused.
 * @param context - The caller's tier and the operation's column.
 * @returns One or two sentences, safe to return to an MCP client.
 */
export function describeDenial(reason: PolicyDenialReason, context: DenialContext): string {
  return DENIAL_MESSAGES[reason](context);
}
