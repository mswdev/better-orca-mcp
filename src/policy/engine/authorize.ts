import type { BackendArgs } from "../../backend/request.js";
import { type CallArguments, classifyCall } from "../../catalog/arguments/call-class.js";
import { classifyRpcCall } from "../../catalog/arguments/parameter-rule.js";
import type { ClassificationLookup } from "../../catalog/classification.js";
import { type CliCatalog, getCliCatalog } from "../../catalog/cli-catalog.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../../catalog/operation.js";
import type { TargetName } from "../../fleet/target.js";
import type { AuthContext } from "../auth-context.js";
import type { ConfirmationOutcome, ConfirmationPrompt, ConfirmFn } from "../confirmation.js";
import type { PolicyDecision, PolicyDenialReason, PolicyDenied, PolicyRequest } from "../gate.js";
import { capTier, type TransportMode } from "../tier.js";
import {
  type ArgumentCheck,
  type ArgumentRefusal,
  checkCallArguments,
  classWithLocalPathFloor,
  joinRefusalSentences,
} from "./argument-check.js";
import { findFoldedCommand, listCommandPaths, withEverySpelling } from "./command-paths.js";
import { type DenialContext, describeDenial } from "./denial-messages.js";
import { matchesDenyPattern } from "./deny-patterns.js";
import { isTargetAllowed, type PolicyConfig } from "./policy-config.js";
import { checkRpcStream } from "./rpc-check.js";
import { CONFIRMED_CLASS, type MatrixRule, TIER_MATRIX } from "./tier-matrix.js";

/** What `authorize` decides from, besides the request. */
export interface AuthorizeDependencies {
  /**
   * The checked-in classification: the only source of an operation's class, and of the argument
   * rules that say which calls keep it.
   */
  readonly lookup: ClassificationLookup;
  /** The operator's policy settings. */
  readonly config: PolicyConfig;
  /** The pinned CLI catalog every `cli:` call's arguments are checked against; the checked-in one by default. */
  readonly catalog?: CliCatalog;
}

/**
 * A request, with the call's arguments when they are known. With arguments, a deny pattern also
 * matches each command path the positional arguments could extend the operation into, and an
 * operation with an argument rule keeps its class only when the arguments are plain. Without
 * them, such an operation is decided by its stricter class.
 */
export type AuthorizeRequest = PolicyRequest & { readonly args?: BackendArgs };

/**
 * How the operation is reached. A `call` answers once, so a streaming method is refused. A
 * `stream` is one of the server's own fixed streams (`SERVER_STREAMS` in `../gate.ts`): opened
 * by the server, or read from its journal by a caller. Only the policy gate passes `stream`, and
 * only for a stream of that table; nothing in a request can choose it.
 */
export type OperationAccess = "call" | "stream";

/** An operation, with the call's arguments when they are known. */
export interface CommandRequest {
  readonly operation: OperationAddress;
  readonly args?: BackendArgs;
}

/** Everything one decision needs once the class and the effective tier are known. */
interface DecisionContext extends DenialContext {
  /** The class applied to this call, or `undefined` when the operation is unclassified. */
  readonly operationClass?: OperationClass;
}

/** The arguments the classifier reads, or `undefined` when there are none it can read. */
function callArgumentsOf(args: BackendArgs | undefined): CallArguments | undefined {
  if (args?.kind !== "cli") {
    return undefined;
  }
  return {
    positionals: args.positionals,
    flags: args.flags,
    hasExecutionHost: args.executionHost !== undefined,
  };
}

/**
 * The request in its canonical form: a `cli:` name that folds positionals into a command becomes
 * that command, with the folded words before the call's own positionals, as Orca reads them. Any
 * other request is returned as it is.
 */
function canonicalRequest<Request extends CommandRequest>(
  request: Request,
  catalog: CliCatalog,
): Request {
  const folded = findFoldedCommand(request.operation, catalog);
  if (folded === undefined) {
    return request;
  }
  const operation: OperationAddress = { surface: "cli", name: folded.command.name };
  const { args } = request;
  if (args?.kind !== "cli") {
    return { ...request, operation };
  }
  const positionals = [...folded.positionals, ...args.positionals];
  return { ...request, operation, args: { ...args, positionals } };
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
 * the operator's target allow-list, the operator's deny patterns, then the call's arguments and
 * transport (`checkCallArguments`: arguments the pinned catalog refuses, an uncatalogued command or
 * a local-path flag over HTTP), then the request's class limit (the call's class must be exactly
 * `classLimit`, when the request sets one), then the tier matrix for the caller's effective tier (never above
 * the server's) and the class of the call, then a human confirmation where the matrix asks for one.
 * Nothing refused for its arguments ever reaches a confirmation prompt.
 *
 * The class of the call is the operation's checked-in class, or the stricter class its argument
 * rule names when the call uses a flag that is not plain, when its positionals cannot be mapped,
 * or when its arguments are not known (`classifyCall`); for a runtime method, when it passes a
 * parameter outside the rule's plain paths or its parameters are not known (`classifyRpcCall`). A call that opens a path on this machine
 * (over stdio, on the `local` target: anywhere else it is refused) is raised to at least `exec`.
 * The decision carries the class applied, so the audit record shows it. Nothing the caller sends
 * counts as a confirmation, and nothing it sends can lower a class: arguments are read only to
 * check them, to match deny patterns against the command paths they could turn the operation into
 * (see `listCommandPaths`) and to find the class of the call.
 *
 * A `cli:` name that folds positionals into a command (`cli:search flaky`, see
 * `findFoldedCommand`) is decided as its canonical form: the command, with the folded words before
 * the call's own positionals. Its arguments, its class and the operator's deny patterns are read
 * that way; the deny patterns also see the name as given. The policy gate refuses such a name
 * before it asks (`findInvalidCall`), so this holds for a direct question and for any later change
 * that lets one through.
 *
 * A `stream` access (see {@link OperationAccess}) is decided the same way, except that the
 * method's streaming is not refused.
 *
 * @param request - Caller, transport, origin, target and operation, and the arguments if known.
 * @param dependencies - The classification lookup and the policy settings.
 * @param access - `call` unless the gate is deciding on one of the server's own streams.
 * @returns The decision. Never rejects for a refusal, and a confirm function that throws or answers
 *   something unknown counts as `unavailable`.
 */
export async function authorize(
  request: AuthorizeRequest,
  dependencies: AuthorizeDependencies,
  access: OperationAccess = "call",
): Promise<PolicyDecision> {
  const catalog = dependencies.catalog ?? getCliCatalog();
  const canonical = canonicalRequest(request, catalog);
  const check = checkArguments(canonical, { lookup: dependencies.lookup, catalog }, access);
  const operationClass = classOfCall(canonical, { ...dependencies, catalog }, check);
  const context: DecisionContext = {
    tier: capTier(request.auth.tier, dependencies.config.serverTier),
    column: operationClass ?? "unclassified",
    operationClass,
  };
  const refusal = findRefusal(request, { config: dependencies.config, catalog }, check);
  if (refusal !== undefined) {
    const { detail, refusedWhole } = refusal;
    return deny(refusal.reason, { ...context, detail, refusedWhole });
  }
  if (request.classLimit !== undefined && operationClass !== request.classLimit) {
    return deny("class_limit", { ...context, classLimit: request.classLimit });
  }
  const rule = TIER_MATRIX[request.mode][context.tier][context.column];
  if (rule === "confirm") {
    return confirmWithHuman(request, context);
  }
  return decideByRule(rule, context);
}

/** The arguments' and transport's check: a call's, or a server stream's. */
function checkArguments(
  request: AuthorizeRequest,
  sources: { readonly lookup: ClassificationLookup; readonly catalog: CliCatalog },
  access: OperationAccess,
): ArgumentCheck {
  const checked = {
    ...request,
    isClassified: isClassifiedMethod(request.operation, sources.lookup),
  };
  return access === "stream"
    ? checkRpcStream(checked, joinRefusalSentences)
    : checkCallArguments(checked, sources.catalog);
}

/**
 * For a runtime method, whether the lookup gives it a class: a method with none has more parameter
 * names refused. Undefined for a CLI command, whose check does not ask.
 */
function isClassifiedMethod(
  operation: OperationAddress,
  lookup: ClassificationLookup,
): boolean | undefined {
  return operation.surface === "rpc" ? lookup.lookup(operation) !== undefined : undefined;
}

/**
 * The class of the call: by operation and argument rule (a runtime method's by its parameters,
 * `classifyRpcCall`), raised when it opens a local path.
 */
function classOfCall(
  request: AuthorizeRequest,
  sources: { readonly lookup: ClassificationLookup; readonly catalog: CliCatalog },
  check: ArgumentCheck,
): OperationClass | undefined {
  const callClass =
    request.operation.surface === "rpc"
      ? classifyRpcCall(request.operation, rpcParamsOf(request.args), sources.lookup)
      : classifyCall(request.operation, callArgumentsOf(request.args), sources);
  return check.opensLocalPath ? classWithLocalPathFloor(callClass) : callClass;
}

/** A runtime-method call's parameters, or `undefined` when they are not known. */
function rpcParamsOf(args: BackendArgs | undefined): unknown {
  return args?.kind === "rpc" ? args.params : undefined;
}

/** What the operator's refusals are read from. */
interface OperatorSources {
  readonly config: PolicyConfig;
  readonly catalog: CliCatalog;
}

/** The first refusal before the matrix: the operator's own, then the arguments' and transport's. */
function findRefusal(
  request: AuthorizeRequest,
  sources: OperatorSources,
  check: ArgumentCheck,
): ArgumentRefusal | undefined {
  const operatorReason = findOperatorRefusal(request, sources);
  return operatorReason === undefined ? check.refusal : { reason: operatorReason };
}

/**
 * The operator's own refusals, which win over everything else. A deny pattern is matched against
 * every command path the call could run, in every spelling Orca accepts for it: those of the name
 * as given and those of its canonical form (see {@link canonicalRequest}).
 */
function findOperatorRefusal(
  request: AuthorizeRequest,
  sources: OperatorSources,
): PolicyDenialReason | undefined {
  const { config, catalog } = sources;
  if (!isTargetAllowed(config, request.target.name)) {
    return "target_not_allowed";
  }
  if (isDeniedByPattern(config, listDenyPaths(request, catalog))) {
    return "denied_by_pattern";
  }
  return undefined;
}

/**
 * Every command path a call could run, in every spelling Orca accepts for it: those of the name
 * as given and those of its canonical form (see {@link canonicalRequest}). The operator's deny
 * patterns are matched against all of them; the policy gate keeps them with the rest of a long
 * answer, so a later page read is matched against the same paths without the call's arguments.
 *
 * @param request - The call's operation, and its arguments when they are known.
 * @param catalog - The pinned CLI catalog.
 * @returns The paths; never empty.
 */
export function listDenyPaths(request: CommandRequest, catalog: CliCatalog): OperationAddress[] {
  const canonical = canonicalRequest(request, catalog);
  return withEverySpelling(
    [
      ...listCommandPaths(request.operation, request.args),
      ...listCommandPaths(canonical.operation, canonical.args),
    ],
    catalog,
  );
}

/** True when an operator's deny pattern matches any of the paths. */
function isDeniedByPattern(config: PolicyConfig, paths: readonly OperationAddress[]): boolean {
  return paths.some((path) => matchesDenyPattern(config.denyPatterns, path));
}

/** What a page read is decided on: who reads now, and what the gate kept of the call. */
export interface PageReadRequest {
  /** The reader, with its tier now. */
  readonly auth: AuthContext;
  /** The transport the read came by. */
  readonly mode: TransportMode;
  /** The target the call ran on. */
  readonly target: TargetName;
  /** The class the gate applied to the call; undefined when it had none. */
  readonly operationClass: OperationClass | undefined;
  /** Every command path the call could run ({@link listDenyPaths}). */
  readonly commandPaths: readonly OperationAddress[];
}

/**
 * Decides whether a client may read the next page of an answer kept for it. A page read runs
 * nothing in Orca, but it hands on what the call returned, so it is decided again on the policy
 * as it stands now: the operator's target allow-list, the deny patterns against every command
 * path the call could run, and the tier matrix for the reader's effective tier and the class the
 * call was given. A matrix rule that asks for a confirmation allows the read without asking: the
 * call was confirmed when it ran, and a read never runs it again. Anything else the matrix says
 * refuses it, with the reason and message a call would get.
 *
 * @param request - The reader and what was kept of the call.
 * @param config - The operator's policy settings.
 * @returns The decision; an allowance is never `confirmedByHuman`.
 */
export function decidePageRead(request: PageReadRequest, config: PolicyConfig): PolicyDecision {
  const { operationClass } = request;
  const context: DecisionContext = {
    tier: capTier(request.auth.tier, config.serverTier),
    column: operationClass ?? "unclassified",
    operationClass,
  };
  if (!isTargetAllowed(config, request.target)) {
    return deny("target_not_allowed", context);
  }
  if (isDeniedByPattern(config, request.commandPaths)) {
    return deny("denied_by_pattern", context);
  }
  const rule = TIER_MATRIX[request.mode][context.tier][context.column];
  return decideByRule(rule === "confirm" ? "allow" : rule, context);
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
