import type { ClassificationLookup } from "../classification.js";
import type { ArgumentRule } from "../classification-row.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { OperationAddress, OperationClass } from "../operation.js";
import { positionalFlagNames, resolveDispatchedCommand } from "./positional-resolution.js";

/**
 * A call's arguments as the classifier reads them. Only the flag names matter, never the values:
 * a rule keeps a call's class by which flags it uses.
 */
export interface CallArguments {
  /** The positionals, in order. */
  readonly positionals: readonly string[];
  /** The flags, by name. */
  readonly flags: Readonly<Record<string, unknown>>;
  /** True when the call names an execution host: another machine than the target's own. */
  readonly hasExecutionHost: boolean;
}

/** Where the classifier reads the class, the rule and the commands' positionals. */
export interface CallClassSources {
  /** The classification lookup. */
  readonly lookup: ClassificationLookup;
  /** The CLI catalog; the checked-in one by default. */
  readonly catalog?: CliCatalog;
}

/** Orca's flag prefix: a positional that starts with it would be read as a flag. */
const FLAG_PREFIX = "--";
const WORD_SEPARATOR = " ";

/** True for a positional Orca would not take as a plain value: empty, or spelled like a flag. */
function isUnmappableToken(positional: string): boolean {
  return positional === "" || positional.startsWith(FLAG_PREFIX);
}

/**
 * The flags a call's positionals fill, as Orca maps them, or `undefined` when they cannot be
 * mapped: the command is not in the catalog, a positional is empty or spelled like a flag, there
 * are more positionals than the command takes, a positional fills a flag the call also passes, or
 * Orca would dispatch another command for them.
 */
function filledFlagNames(
  operation: OperationAddress,
  args: CallArguments,
  catalog: CliCatalog,
): readonly string[] | undefined {
  if (args.positionals.length === 0) {
    return [];
  }
  const command = catalog.findCommand(operation.name);
  if (command === undefined || args.positionals.some(isUnmappableToken)) {
    return undefined;
  }
  const isTooMany = args.positionals.length > command.positionals.length;
  if (isTooMany && !command.variadicPositional) {
    return undefined;
  }
  const names = positionalFlagNames(command, args.positionals.length);
  const words = [...operation.name.split(WORD_SEPARATOR), ...args.positionals];
  const isConflict = names.some((name) => Object.hasOwn(args.flags, name));
  const isDispatchedElsewhere = resolveDispatchedCommand(catalog.commands, words) !== command.name;
  return isConflict || isDispatchedElsewhere ? undefined : names;
}

/** True when the arguments are known and every flag they use is plain under the rule. */
function keepsRowClass(
  operation: OperationAddress,
  args: CallArguments | undefined,
  scope: { readonly rule: ArgumentRule; readonly catalog: CliCatalog },
): boolean {
  if (args === undefined || args.hasExecutionHost || operation.surface !== "cli") {
    return false;
  }
  const filled = filledFlagNames(operation, args, scope.catalog);
  if (filled === undefined) {
    return false;
  }
  const plain = new Set(scope.rule.plainFlags.map((flag) => flag.name));
  return [...Object.keys(args.flags), ...filled].every((name) => plain.has(name));
}

/**
 * The class of one call: its operation's class, or the stricter class of the operation's argument
 * rule when the call is not plain. A call is plain only when its arguments are known and every flag
 * it passes, and every flag its positionals fill, is one of the rule's plain flags. Every other
 * case gets the stricter class: arguments not known (a decision made before the call is built),
 * RPC arguments, an execution host, positionals that cannot be mapped, and any flag not listed,
 * including one Orca adds after the pin. Nothing a caller sends can lower a class.
 *
 * @param operation - The operation.
 * @param args - The call's arguments, or `undefined` when they are not known.
 * @param sources - The classification lookup, and the catalog for positional names.
 * @returns The class to decide by, or `undefined` when the operation is unclassified.
 * @example
 * // With the checked-in table, `orchestration send` is `message` with plain flags and `write`
 * // otherwise:
 * classifyCall(send, { positionals: [], flags: { to, subject, body }, hasExecutionHost: false },
 *   { lookup }); // "message"
 * classifyCall(send, { positionals: [], flags: { to, subject, interrupt: true },
 *   hasExecutionHost: false }, { lookup }); // "write"
 */
export function classifyCall(
  operation: OperationAddress,
  args: CallArguments | undefined,
  sources: CallClassSources,
): OperationClass | undefined {
  const rowClass = sources.lookup.lookup(operation);
  const rule = sources.lookup.argumentRule?.(operation);
  if (rowClass === undefined || rule === undefined) {
    return rowClass;
  }
  const catalog = sources.catalog ?? getCliCatalog();
  return keepsRowClass(operation, args, { rule, catalog }) ? rowClass : rule.otherwise;
}
