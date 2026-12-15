import type { OperationAddress } from "../../../catalog/operation.js";
import { type ExecutionHost, formatExecutionHostFlag } from "../../../fleet/execution-host.js";
import { LOCAL_TARGET_NAME, type Target } from "../../../fleet/target.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import type { CliArgs } from "../../request.js";
import {
  assertNotBareLink,
  renderFlag,
  renderFlagTokens,
  renderPositionals,
} from "../argument-rendering.js";
import type { CliInvocation } from "../cli-invocation.js";
import { isLongWait } from "../long-waits.js";
import { commandCandidates } from "./command-candidates.js";
import { applyCommandPinning } from "./command-pinning.js";

/**
 * Decides whether an operation acts on the machine running this server instead of on a target
 * (Orca's `environment`, `host list`, `serve`, `agent-context`, ...). Supplied by the catalog;
 * the backend keeps no list of its own.
 */
export type ActsOnThisMachine = (operation: OperationAddress) => boolean;

/** A routed CLI call: the target, the operation and its CLI arguments. */
export interface CliCall {
  readonly target: Target;
  readonly operation: OperationAddress;
  readonly args: CliArgs;
}

/** The routing flag Orca reads to choose a runtime. */
const ENVIRONMENT_FLAG = "environment";
/** The flag the backend renders from `CliArgs.executionHost`. */
const HOST_FLAG = "host";
/** `--json` on every call. */
const JSON_TOKEN = renderFlag("json", true);
/** Orca's commands that manage this machine's saved pairings. */
const ENVIRONMENT_FAMILY = "environment";

/**
 * Renders a routed call into a CLI invocation, or refuses it.
 *
 * Order: caller arguments are validated; a paired call to an operation that acts on this machine
 * is refused; the pinning table runs; then `--json`, the routing flag and `--host` are appended.
 *
 * Argument order, which the policy gate relies on: the operation's name words, then the caller's
 * positionals, then the caller's flags, each one token as `--name=value` (or `--name`), then the
 * flags the backend adds. Positionals come before every flag, so no bare flag can take one as its
 * value, and every positional is a command word to Orca.
 *
 * @param call - Target, operation and CLI arguments.
 * @param actsOnThisMachine - The catalog's predicate.
 * @returns Everything but the limits: argument list, context, queue key and whether it waits.
 * @throws OrcaBackendError `target_selection_rejected`, `invalid_arguments` or `not_supported`.
 */
export function planCliCall(
  call: CliCall,
  actsOnThisMachine: ActsOnThisMachine,
): Pick<CliInvocation, "argv" | "context" | "queueKey" | "isLongWait"> {
  const context: CallContext = { target: call.target.name, operation: call.operation };
  const positionals = renderPositionals(call.args.positionals, context);
  const flagTokens = renderFlagTokens(call.args.flags, context);
  assertNotBareLink([...call.operation.name.split(" "), ...positionals, ...flagTokens], context);
  const candidates = commandCandidates(call.operation, positionals);
  const actsHere = candidates.some((name) => actsOnThisMachine({ surface: "cli", name }));
  if (call.target.kind === "paired" && actsHere) {
    throw callError(context, "not_supported", "This operation acts on this server's own machine.");
  }
  const words = [...call.operation.name.split(" "), ...positionals];
  const pinned = applyCommandPinning(
    { candidates, words, flags: call.args.flags, targetKind: call.target.kind },
    context,
  );
  const argv = [
    ...call.operation.name.split(" "),
    ...positionals,
    ...flagTokens,
    ...pinned,
    JSON_TOKEN,
    ...routingTokens(call.target, candidates, actsHere),
    ...hostTokens(call.args.executionHost, context),
  ];
  const waits = isLongWait(candidates, call.args.flags);
  return { argv, context, queueKey: call.target.name, isLongWait: waits };
}

/**
 * The routing flag. A paired target is named by its saved environment. The local target is
 * pinned with `--environment local`, which makes Orca use this machine's runtime and ignore any
 * ambient selection (`isLocalEnvironmentSelector` in `src/cli/hosts/local-environment-selector.ts`).
 * Commands that act on this machine take no routing flag: some refuse even `--environment local`
 * (`rejectRemoteSelectionFlags` in `src/cli/dispatch/remote-selection-flag-rejection.ts`,
 * `refuseLocalManagementSelector` for `environment *`), and with the ambient variables withheld
 * they run on this machine anyway.
 */
function routingTokens(target: Target, candidates: readonly string[], actsHere: boolean): string[] {
  if (target.kind === "paired") {
    return [renderFlag(ENVIRONMENT_FLAG, target.environmentName)];
  }
  if (actsHere || candidates[0] === ENVIRONMENT_FAMILY) {
    return [];
  }
  return [renderFlag(ENVIRONMENT_FLAG, LOCAL_TARGET_NAME)];
}

/** `--host` from the typed execution host, rendered only by `formatExecutionHostFlag`. */
function hostTokens(host: ExecutionHost | undefined, context: CallContext): string[] {
  if (host === undefined) {
    return [];
  }
  try {
    return [renderFlag(HOST_FLAG, formatExecutionHostFlag(host))];
  } catch {
    throw callError(context, "invalid_arguments", "The execution host is not valid.");
  }
}
