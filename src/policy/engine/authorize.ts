import type { BackendArgs } from "../../backend/request.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { formatOperationAddress, type OperationClass } from "../../catalog/operation.js";
import type { ConfirmationOutcome, ConfirmationPrompt, ConfirmFn } from "../confirmation.js";
import type { PolicyDecision, PolicyDenialReason, PolicyDenied, PolicyRequest } from "../gate.js";
import { capTier } from "../tier.js";
import { listCommandPaths } from "./command-paths.js";
import { type DenialContext, describeDenial } from "./denial-messages.js";
import { matchesDenyPattern } from "./deny-patterns.js";
import { isTargetAllowed, type PolicyConfig } from "./policy-config.js";
import { CONFIRMED_CLASS, type MatrixRule, TIER_MATRIX } from "./tier-matrix.js";

/** What `authorize` decides from, besides the request. */
export interface AuthorizeDependencies {
  /** The checked-in classification: the only source of an operation's class. */
  readonly lookup: ClassificationLookup;
  /** The operator's policy settings. */
  readonly config: PolicyConfig;
}

/**
 * A request, with the call's arguments when they are known. With arguments, a deny pattern also
 * matches each command path the positional arguments could extend the operation into.
 */
export type AuthorizeRequest = PolicyRequest & { readonly args?: BackendArgs };

/** Everything one decision needs once the class and the effective tier are known. */
interface DecisionContext extends DenialContext {
  /** The operation's class, or `undefined` when it is unclassified. */
  readonly operationClass?: OperationClass;
}

/** Every answer a confirm function may give. Anything else counts as `unavailable`. */
const CONFIRMATION_OUTCOMES: readonly ConfirmationOutcome[] = [
  "confirmed",
  "declined",
  "unavailable",
  "pending",
];

/** The denial reason for each answer that is not a confirmation. */
const UNCONFIRMED_REASONS: Readonly<
  Record<Exclude<ConfirmationOutcome, "confirmed">, PolicyDenialReason>
> = {
  declined: "confirmation_declined",
  unavailable: "confirmation_unavailable",
  pending: "confirmation_pending",
};

/**
 * Decides whether a request may run. Checks run in this order and the first refusal wins:
 * the operator's target allow-list, the operator's deny patterns, then the tier matrix for the
 * caller's effective tier (never above the server's) and the operation's checked-in class, then a
 * human confirmation where the matrix asks for one. Nothing the caller sends counts as a
 * confirmation: arguments are read only to match deny patterns against the command paths they
 * could turn the operation into (see `listCommandPaths`).
 *
 * @param request - Caller, transport, origin, target and operation, and the arguments if known.
 * @param dependencies - The classification lookup and the policy settings.
 * @returns The decision. Never rejects for a refusal, and a confirm function that throws or answers
 *   something unknown counts as `unavailable`.
 */
export async function authorize(
  request: AuthorizeRequest,
  dependencies: AuthorizeDependencies,
): Promise<PolicyDecision> {
  const operationClass = dependencies.lookup.lookup(request.operation);
  const context: DecisionContext = {
    tier: capTier(request.auth.tier, dependencies.config.serverTier),
    column: operationClass ?? "unclassified",
    operationClass,
  };
  const operatorReason = findOperatorRefusal(request, dependencies.config);
  if (operatorReason !== undefined) {
    return deny(operatorReason, context);
  }
  const rule = TIER_MATRIX[request.mode][context.tier][context.column];
  if (rule === "confirm") {
    return confirmWithHuman(request, context);
  }
  return decideByRule(rule, context);
}

/** The operator's own refusals, which win over everything else. */
function findOperatorRefusal(
  request: AuthorizeRequest,
  config: PolicyConfig,
): PolicyDenialReason | undefined {
  if (!isTargetAllowed(config, request.target.name)) {
    return "target_not_allowed";
  }
  const paths = listCommandPaths(request.operation, request.args);
  if (paths.some((path) => matchesDenyPattern(config.denyPatterns, path))) {
    return "denied_by_pattern";
  }
  return undefined;
}

/** Turns a matrix rule that needs no confirmation into a decision. */
function decideByRule(
  rule: Exclude<MatrixRule, "confirm">,
  context: DecisionContext,
): PolicyDecision {
  if (rule === "allow") {
    return { allowed: true, operationClass: context.operationClass, confirmedByHuman: false };
  }
  return deny(rule, context);
}

/**
 * Asks the human, through the caller's confirm function, unless the call comes from a sandbox
 * script (never confirmable) or the caller has no way to ask.
 */
async function confirmWithHuman(
  request: PolicyRequest,
  context: DecisionContext,
): Promise<PolicyDecision> {
  if (request.origin === "sandbox") {
    return deny("sandbox_destructive", context);
  }
  if (request.confirm === undefined) {
    return deny("confirmation_unavailable", context);
  }
  const outcome = await askHuman(request.confirm, buildPrompt(request));
  if (outcome === "confirmed") {
    return { allowed: true, operationClass: context.operationClass, confirmedByHuman: true };
  }
  return deny(UNCONFIRMED_REASONS[outcome], context);
}

/** Calls the confirm function, failing closed on a throw or an unknown answer. */
async function askHuman(
  confirm: ConfirmFn,
  prompt: ConfirmationPrompt,
): Promise<ConfirmationOutcome> {
  try {
    const outcome = await confirm(prompt);
    return CONFIRMATION_OUTCOMES.includes(outcome) ? outcome : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** The prompt shows the operation and target only: nothing the caller wrote. */
function buildPrompt(request: PolicyRequest): ConfirmationPrompt {
  const operation = formatOperationAddress(request.operation);
  return {
    target: request.target.name,
    operation: request.operation,
    operationClass: CONFIRMED_CLASS,
    summary: `Run the ${CONFIRMED_CLASS} operation ${operation} on target ${request.target.name}`,
  };
}

/** Builds a denial with its client-safe message. */
function deny(reason: PolicyDenialReason, context: DecisionContext): PolicyDenied {
  return {
    allowed: false,
    reason,
    message: describeDenial(reason, context),
    ...(context.operationClass === undefined ? {} : { operationClass: context.operationClass }),
  };
}
