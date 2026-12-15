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
import { applyCommandPinning, type PinningInput } from "./command-pinning.js";
import { findSecondRuntimeRow, type SecondRuntimeRow } from "./second-runtime.js";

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

/** A planned call: its invocation without limits, and the second runtime it opens, if any. */
export type CliCallPlan = Pick<CliInvocation, "argv" | "context" | "queueKey" | "isLongWait"> & {
  /** The row of `SECOND_RUNTIME_ROWS` the call matches; the backend checks it before it runs. */
  readonly secondRuntime: SecondRuntimeRow | undefined;
};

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
 * @returns Everything but the limits: argument list, context, queue key, whether it waits, and
 *   the second runtime it opens (checked by the backend, which needs configuration for it).
 * @throws OrcaBackendError `target_selection_rejected`, `invalid_arguments` or `not_supported`.
 */
export function planCliCall(call: CliCall, actsOnThisMachine: ActsOnThisMachine): CliCallPlan {
  const context: CallContext = { target: call.target.name, operation: call.operation };
  const { flagTokens, input } = renderCall(call, context);
  const actsHere = input.candidates.some((name) => actsOnThisMachine({ surface: "cli", name }));
  if (call.target.kind === "paired" && actsHere) {
    throw callError(context, "not_supported", "This operation acts on this server's own machine.");
  }
  const argv = [
    ...input.words,
    ...flagTokens,
    ...applyCommandPinning(input, context),
    JSON_TOKEN,
    ...routingTokens(call.target, input.candidates, actsHere),
    ...hostTokens(call.args.executionHost, context),
  ];
  return {
    argv,
    context,
    queueKey: call.target.name,
    isLongWait: isLongWait(input.candidates, call.args.flags),
    secondRuntime: findSecondRuntimeRow(input),
  };
}

/** A call's checked caller tokens, and what the per-command tables read about it. */
interface RenderedCall {
  /** The caller's flags, each one `--name=value` token (or `--name`). */
  readonly flagTokens: readonly string[];
  /** Candidates, words (the operation's name words, then the positionals), flags and kind. */
  readonly input: PinningInput;
}

/** Renders and checks the caller's positionals and flags, and finds the candidate commands. */
function renderCall(call: CliCall, context: CallContext): RenderedCall {
  const positionals = renderPositionals(call.args.positionals, context);
  const flagTokens = renderFlagTokens(call.args.flags, context);
  const words = [...call.operation.name.split(" "), ...positionals];
  assertNotBareLink([...words, ...flagTokens], context);
  const candidates = commandCandidates(call.operation, positionals);
  return {
    flagTokens,
    input: { candidates, words, flags: call.args.flags, targetKind: call.target.kind },
  };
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
