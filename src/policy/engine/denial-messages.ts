import type { OperationClass } from "../../catalog/operation.js";
import type { PolicyDenialReason } from "../gate.js";
import type { Tier } from "../tier.js";
import { LOWEST_TIER_FOR_COLUMN, type MatrixColumn } from "./tier-matrix.js";

/**
 * What a denial message may mention: the caller's own tier, the operation's column and, for a
 * refusal of the call's arguments, which arguments were refused.
 */
export interface DenialContext {
  /** The caller's effective tier. */
  readonly tier: Tier;
  /** The operation's class, or `unclassified`. */
  readonly column: MatrixColumn;
  /**
   * Which arguments were refused, in sentences that name a flag or a positional's index and never
   * repeat a value the client sent; for `tool_only_method`, which tool may call the method. Only
   * those two reasons read it.
   */
  readonly detail?: string;
  /**
   * True when the operation itself is refused, whatever its arguments: a command or a method this
   * server refuses whole. Only `arguments_refused` reads it, to choose its lead-in.
   */
  readonly refusedWhole?: boolean;
  /** The class the request was limited to. Only `class_limit` reads it. */
  readonly classLimit?: OperationClass;
}

/** The lead-in of a refusal of the call's arguments. */
const ARGUMENTS_LEAD_IN =
  "The arguments do not fit this operation at the Orca release this server was built for.";

/** The lead-in of a refusal of the operation itself, whatever its arguments. */
const REFUSED_WHOLE_LEAD_IN =
  "This server refuses this operation in every tier, whatever its arguments.";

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
  arguments_refused: (context) =>
    `${context.refusedWhole === true ? REFUSED_WHOLE_LEAD_IN : ARGUMENTS_LEAD_IN} ${context.detail ?? ""}`.trim(),
  uncatalogued_over_http: () =>
    "This server's catalog of Orca commands and runtime methods has no such operation, so nothing shows that it does not act on the machine running this server; over HTTP it is never allowed.",
  streaming_method: () =>
    "This runtime method streams its results as a subscription, and a call here answers only once, so it did not run.",
  subscription_method: () =>
    "This runtime method ends a subscription. This server manages its own subscriptions to Orca's runtime, and a client has none of its own to end, so it did not run.",
  tool_only_method: (context) =>
    `This runtime method is reachable through one tool only, and not through this one. ${context.detail ?? ""}`.trim(),
  class_limit: (context) =>
    `This call is classed "${context.column}", and it was asked for by something that runs only "${context.classLimit}" calls, so it did not run.`,
  local_path_over_http: () =>
    "This call would make Orca open a file on the machine running this server (a file flag, or a positional that names a file), so it is never allowed over HTTP. Pass the text itself instead, where the operation takes it.",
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
