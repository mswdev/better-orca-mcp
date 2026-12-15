import type { BackendArgs, CliArgs } from "../../backend/request.js";
import type { ArgumentError } from "../../catalog/arguments/argument-error.js";
import { validateCliArguments } from "../../catalog/arguments/argument-validation.js";
import { findLocalPathUses } from "../../catalog/arguments/local-path-uses.js";
import { findRefusedFlagValues } from "../../catalog/backend-handling.js";
import type { CliCommandEntry } from "../../catalog/catalog-entry.js";
import type { CliCatalog } from "../../catalog/cli-catalog.js";
import type { OperationClass } from "../../catalog/operation.js";
import type { PolicyDenialReason, PolicyRequest } from "../gate.js";
import { checkRpcCall } from "./rpc-check.js";

/**
 * The gate's check of a CLI call's arguments against the pinned catalog, and of what those
 * arguments reach on the machine running this server. It runs for every `cli:` call, curated ones
 * included, so every caller of the gate inherits it.
 */

/** A refusal of the call because of its arguments or its transport. */
export interface ArgumentRefusal {
  /** Why. */
  readonly reason: PolicyDenialReason;
  /**
   * For `arguments_refused`: which arguments, never repeating a value. For `tool_only_method`: the
   * tool to call instead.
   */
  readonly detail?: string;
  /**
   * True when the operation itself is refused, whatever its arguments: a command in
   * `BACKEND_REFUSED_COMMAND_ROWS` or a method in `RPC_REFUSED_METHODS`. The reason stays
   * `arguments_refused`; only the denial's lead-in reads it.
   */
  readonly refusedWhole?: boolean;
}

/** What the check found. */
export interface ArgumentCheck {
  /** The refusal, when there is one. */
  readonly refusal?: ArgumentRefusal;
  /**
   * True when the call makes the CLI open a path on the machine running this server. Only an
   * accepted call over stdio to the `local` target can have it: anywhere else such a call is refused.
   */
  readonly opensLocalPath: boolean;
}

/** What the check reads of a request. */
export type ArgumentCheckRequest = Pick<PolicyRequest, "mode" | "target" | "operation" | "tool"> & {
  /** The call's arguments; without them only the command itself is checked. */
  readonly args?: BackendArgs;
  /**
   * Whether the gate's classification lookup gives the operation a class. An `rpc:` method with
   * none has more parameter names refused. When left out, the checked-in table decides.
   */
  readonly isClassified?: boolean;
};

/**
 * The lowest class a call that opens a path on this machine may have: reading or writing any file
 * the server's user can reach amounts to running commands here.
 */
export const LOCAL_PATH_FLOOR_CLASS: OperationClass = "exec";

/** The classes below {@link LOCAL_PATH_FLOOR_CLASS}, which such a call is raised from. */
const BELOW_LOCAL_PATH_FLOOR: readonly OperationClass[] = ["read", "message", "write"];

/** The most refused arguments one denial names; the rest are counted. */
export const MAX_DESCRIBED_ARGUMENT_ERRORS = 3;

const ACCEPTED: ArgumentCheck = { opensLocalPath: false };

/** Everything one CLI check reads. */
interface CliScope {
  readonly request: ArgumentCheckRequest;
  readonly args: CliArgs;
  /** The command the name resolves to; undefined when the catalog has no such command. */
  readonly command: CliCommandEntry | undefined;
  readonly catalog: CliCatalog;
}

/**
 * Checks one call before the tier matrix decides it.
 *
 * - Over HTTP, a command the pinned catalog does not have is refused in every tier, with or
 *   without arguments: nothing shows that it does not act on the server's own machine.
 * - Over HTTP, a call that opens a local path is refused in every tier, on every target. This is
 *   keyed on the transport, never on the target's kind.
 * - Otherwise, arguments the catalog refuses are refused (`validateCliArguments`): this includes a
 *   local-path flag, or a positional that fills one, on a paired target.
 * - Over stdio, a command the catalog does not have is left to the tier matrix, where it is
 *   unclassified and needs the `full` tier.
 *
 * An `rpc:` call is checked by `checkRpcCall`. A CLI call without arguments is checked only for
 * its command.
 *
 * @param request - Transport, target, operation and, when known, the arguments.
 * @param catalog - The pinned CLI catalog.
 * @returns The refusal, if any, and whether the call opens a path on this machine.
 */
export function checkCallArguments(
  request: ArgumentCheckRequest,
  catalog: CliCatalog,
): ArgumentCheck {
  if (request.operation.surface === "rpc") {
    return checkRpcCall(request, joinRefusalSentences);
  }
  const command = catalog.findCommand(request.operation.name);
  if (command === undefined && request.mode === "http") {
    return { refusal: { reason: "uncatalogued_over_http" }, opensLocalPath: false };
  }
  if (request.args?.kind !== "cli") {
    return ACCEPTED;
  }
  return checkCliArguments({ request, args: request.args, command, catalog });
}

/** The checks that read a CLI call's arguments. */
function checkCliArguments(scope: CliScope): ArgumentCheck {
  const { request, args, command } = scope;
  const uses = command === undefined ? [] : findLocalPathUses(command, args);
  if (uses.length > 0 && request.mode === "http") {
    return { refusal: { reason: "local_path_over_http" }, opensLocalPath: true };
  }
  const validation = validateCliArguments(request.operation.name, args, {
    targetKind: request.target.kind,
    catalog: scope.catalog,
  });
  // A command the catalog lacks reaches this point only over stdio, where the matrix decides it.
  const errors = validation.ok ? [] : validation.errors.filter(isNotUnknownCommand);
  const sentences = [
    ...errors.map((error) => error.message),
    ...refusedFlagValueSentences(command?.name ?? request.operation.name, args),
  ];
  if (sentences.length > 0) {
    const detail = joinRefusalSentences(sentences);
    // `always_refused` comes from findBackendRefusal: the command is refused whatever its arguments.
    const refusedWhole = errors.some((error) => error.code === "always_refused");
    const refusal = {
      reason: "arguments_refused",
      detail,
      ...(refusedWhole ? { refusedWhole } : {}),
    } as const;
    return { refusal, opensLocalPath: uses.length > 0 };
  }
  return { opensLocalPath: uses.length > 0 };
}

/** One sentence per flag value the server refuses for the command (`CLI_REFUSED_FLAG_VALUES`). */
function refusedFlagValueSentences(command: string, args: CliArgs): string[] {
  return findRefusedFlagValues(command, args.flags).map(
    (rule) => `This value is refused: ${rule.described}.`,
  );
}

/** True for every error except the catalog lacking the command. */
function isNotUnknownCommand(error: ArgumentError): boolean {
  return error.code !== "unknown_command";
}

/**
 * The first few refusal sentences, and how many more there were.
 *
 * @param sentences - One sentence per refused argument, never repeating a value.
 * @returns One detail for an `arguments_refused` denial.
 */
export function joinRefusalSentences(sentences: readonly string[]): string {
  const described = sentences.slice(0, MAX_DESCRIBED_ARGUMENT_ERRORS);
  const more = sentences.length - described.length;
  return more > 0 ? `${described.join(" ")} (${more} more.)` : described.join(" ");
}

/**
 * The class a call has once it is known to open a path on this machine: at least
 * {@link LOCAL_PATH_FLOOR_CLASS}. A stricter class (`exec`, `destructive`, `admin`, `self`) is
 * kept; an unclassified operation stays unclassified.
 *
 * @param operationClass - The class the call has by its operation and argument rule.
 * @returns The class to decide by.
 * @example classWithLocalPathFloor("write") // "exec"
 */
export function classWithLocalPathFloor(
  operationClass: OperationClass | undefined,
): OperationClass | undefined {
  if (operationClass === undefined || !BELOW_LOCAL_PATH_FLOOR.includes(operationClass)) {
    return operationClass;
  }
  return LOCAL_PATH_FLOOR_CLASS;
}
