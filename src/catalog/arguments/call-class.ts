import type { ClassificationLookup } from "../classification.js";
import type { ArgumentRule, PlainValueKind, RuleFlag } from "../classification-row.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import type { OperationAddress, OperationClass } from "../operation.js";
import { positionalFlagNames, resolveDispatchedCommand } from "./positional-resolution.js";

/**
 * A call's arguments as the classifier reads them. A rule keeps a call's class by which flags it
 * uses and, for a flag limited to one kind of value, by that value.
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

/**
 * The pattern a whole value of each kind must match. Orca issues a terminal handle as `term_` and
 * a UUID (src/main/runtime/terminal/identity/terminal-handle-bindings.ts:178); the pattern is the
 * one `TERMINAL_HANDLE_PATTERN` in `src/policy/access/operations/orca-identifiers.ts` uses, and a
 * test keeps them equal. Orca compares a search scope with `===` against `conversation` and `all`
 * (src/cli/session-search/search-command-arguments.ts:33-49,142), so only the exact word counts.
 */
export const PLAIN_VALUE_PATTERNS: Readonly<Record<PlainValueKind, RegExp>> = {
  "terminal-handle": /^term_[A-Za-z0-9_-]{1,128}$/,
  "conversation-scope": /^conversation$/,
};

/** A flag a call uses, by name, with its value. */
type FlagUse = readonly [name: string, value: unknown];

/** Orca's flag prefix: a positional that starts with it would be read as a flag. */
const FLAG_PREFIX = "--";
const WORD_SEPARATOR = " ";

/** True for a positional Orca would not take as a plain value: empty, or spelled like a flag. */
function isUnmappableToken(positional: string): boolean {
  return positional === "" || positional.startsWith(FLAG_PREFIX);
}

/**
 * The flags a call's positionals fill, with their values, as Orca maps them, or `undefined` when
 * they cannot be mapped: the command is not in the catalog or takes no positionals, a positional
 * is empty or spelled like a flag, there are more positionals than the command takes, a positional
 * fills a flag the call also passes, or Orca would dispatch another command for them.
 */
function filledFlags(
  operation: OperationAddress,
  args: CallArguments,
  catalog: CliCatalog,
): readonly FlagUse[] | undefined {
  if (args.positionals.length === 0) {
    return [];
  }
  const command = catalog.findCommand(operation.name);
  const hasNoPositionals = command === undefined || command.positionals.length === 0;
  if (hasNoPositionals || args.positionals.some(isUnmappableToken)) {
    return undefined;
  }
  const isTooMany = args.positionals.length > command.positionals.length;
  if (isTooMany && !command.variadicPositional) {
    return undefined;
  }
  const names = positionalFlagNames(command, args.positionals.length);
  const words = [...operation.name.split(WORD_SEPARATOR), ...args.positionals];
  const isConflict = names.some((name) => Object.hasOwn(args.flags, name));
  const isDispatchedElsewhere =
    resolveDispatchedCommand(words, catalog)?.command.name !== command.name;
  if (isConflict || isDispatchedElsewhere) {
    return undefined;
  }
  // Every positional has a name here: the command takes at least one, and extras of a variadic
  // command fill its last.
  return args.positionals.map((value, index): FlagUse => [names[index], value]);
}

/** True when a flag is plain, with a value of its kind where it names one. */
function isPlainUse(flag: RuleFlag | undefined, value: unknown): boolean {
  if (flag === undefined) {
    return false;
  }
  if (flag.plainValue === undefined) {
    return true;
  }
  return typeof value === "string" && PLAIN_VALUE_PATTERNS[flag.plainValue].test(value);
}

/**
 * True when a value reaches Orca: the backend renders one token per item of a list, so an empty
 * list passes nothing, and Orca never sees the flag.
 */
function isPassed(value: unknown): boolean {
  return !Array.isArray(value) || value.length > 0;
}

/** True when the rule requires no flag, or the call passes one of those it requires. */
function hasRequiredFlag(rule: ArgumentRule, uses: readonly FlagUse[]): boolean {
  const required = rule.requiresOneOf;
  if (required === undefined) {
    return true;
  }
  return uses.some(([name, value]) => required.includes(name) && isPassed(value));
}

/**
 * True when the arguments are known, every flag they use is plain with its value, and they use a
 * flag the rule requires.
 */
function keepsRowClass(
  operation: OperationAddress,
  args: CallArguments | undefined,
  scope: { readonly rule: ArgumentRule; readonly catalog: CliCatalog },
): boolean {
  if (args === undefined || args.hasExecutionHost || operation.surface !== "cli") {
    return false;
  }
  const filled = filledFlags(operation, args, scope.catalog);
  if (filled === undefined) {
    return false;
  }
  const plain = new Map(scope.rule.plainFlags.map((flag) => [flag.name, flag]));
  const uses = [...Object.entries(args.flags), ...filled];
  const isPlain = uses.every(([name, value]) => isPlainUse(plain.get(name), value));
  return isPlain && hasRequiredFlag(scope.rule, uses);
}

/**
 * The class of one call: its operation's class, or the stricter class of the operation's argument
 * rule when the call is not plain. A call is plain only when its arguments are known and every flag
 * it passes, and every flag its positionals fill, is one of the rule's plain flags, with a single
 * value of the flag's kind where the rule limits it (`--to` only to a terminal handle), and it
 * passes one of the flags the rule requires, where it requires any (`search` keeps `read` only
 * with `--scope conversation` or `--index-status`). Every other case gets the stricter class:
 * arguments not known (a decision made before the call is built), RPC arguments, an execution
 * host, positionals that cannot be mapped, a value of the wrong kind, a required flag left out,
 * and any flag not listed, including one Orca adds after the pin. Nothing a caller sends can lower
 * a class.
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
  const rule = sources.lookup.argumentRule(operation);
  if (rowClass === undefined || rule === undefined) {
    return rowClass;
  }
  const catalog = sources.catalog ?? getCliCatalog();
  return keepsRowClass(operation, args, { rule, catalog }) ? rowClass : rule.otherwise;
}
