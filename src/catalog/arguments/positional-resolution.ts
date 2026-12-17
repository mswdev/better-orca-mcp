import type { CliCommandEntry } from "../catalog-entry.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";

/**
 * Which command Orca dispatches for a call's words, and which words it reads as positionals. This
 * is the one copy of the rule in this server: the policy gate, the secret-flag masker, the
 * argument checks and the CLI backend all read it here.
 *
 * Orca reads every leading word that is not a flag as part of the command path
 * (`parseArgs` in `src/cli/arguments/args.ts`, pinned commit). It then takes, in spec order, the
 * first command that has positionals or aliases whose path (or an alias's path) the words start
 * with and that takes the words left over as positionals (`normalizeCommandPositionals`), and
 * otherwise looks the whole path up (`findCommandSpec`), refusing the words when no command has
 * it. Where Orca would refuse them (too many positionals, an unknown word), the rule here names the
 * longest prefix that is a command instead, so every check keyed on the command holds there too:
 * `serve foo` is `serve`. At the pinned catalog Orca's first match is always that longest prefix
 * as well (a test beside this file keeps that true), so the command is the longest prefix of the
 * words that names one.
 */

/** What separates the words of a command name. */
const WORD_SEPARATOR = " ";

/** One catalog command that a prefix of a call's words names. */
export interface CommandPrefix {
  /** The command; an alias's words give its canonical command. */
  readonly command: CliCommandEntry;
  /** How many of the words the command's path (or the alias's) takes. */
  readonly pathLength: number;
}

/** The command Orca dispatches, and the words after its path, which Orca reads as positionals. */
export interface DispatchedCommand {
  /** The command; an alias's words give its canonical command. */
  readonly command: CliCommandEntry;
  /** The words left over, in order. */
  readonly positionals: readonly string[];
}

/** The most words of any command name or alias, by catalog: no longer prefix can name one. */
const longestNames = new WeakMap<CliCatalog, number>();

/** The most words any name of the catalog has, worked out once per catalog. */
function longestNameWordCount(catalog: CliCatalog): number {
  const known = longestNames.get(catalog);
  if (known !== undefined) {
    return known;
  }
  const longest = catalog.names.reduce(
    (most, name) => Math.max(most, name.split(WORD_SEPARATOR).length),
    0,
  );
  longestNames.set(catalog, longest);
  return longest;
}

/**
 * Every prefix of the words that names a catalog command or alias, shortest first. Only prefixes
 * up to the catalog's longest name are looked up, so a call with many words costs no more than one
 * with a few.
 *
 * @param words - The operation's name words, then the positionals Orca would read as words.
 * @param catalog - The pinned CLI catalog; the checked-in one by default.
 * @returns One entry per prefix that names a command; empty when none does.
 * @example
 * findCommandPrefixes(["bot", "tools", "connect", "github"])
 * // [{ command: <bot tools connect>, pathLength: 3 }]
 */
export function findCommandPrefixes(
  words: readonly string[],
  catalog: CliCatalog = getCliCatalog(),
): CommandPrefix[] {
  const lengths = Math.min(words.length, longestNameWordCount(catalog));
  return Array.from({ length: lengths }, (_, index) => index + 1).flatMap((pathLength) => {
    const command = catalog.findCommand(words.slice(0, pathLength).join(WORD_SEPARATOR));
    return command === undefined ? [] : [{ command, pathLength }];
  });
}

/** The commands Orca's normalization considers, in spec order, by catalog. */
const normalizingCommands = new WeakMap<CliCatalog, readonly CliCommandEntry[]>();

/** The commands with positionals or aliases, in the order Orca registers them. */
function commandsInSpecOrder(catalog: CliCatalog): readonly CliCommandEntry[] {
  const known = normalizingCommands.get(catalog);
  if (known !== undefined) {
    return known;
  }
  const ordered = catalog.commands
    .filter((command) => command.positionals.length > 0 || command.aliases.length > 0)
    .sort((left, right) => left.order - right.order);
  normalizingCommands.set(catalog, ordered);
  return ordered;
}

/** How many words a path of the command takes, when the words start with it and it takes the rest. */
function matchedPathLength(command: CliCommandEntry, words: readonly string[]): number | undefined {
  const paths = [command.name, ...command.aliases].map((path) => path.split(WORD_SEPARATOR));
  const path = paths.find((candidate) => {
    const positionalCount = words.length - candidate.length;
    const fits = command.variadicPositional || positionalCount <= command.positionals.length;
    return positionalCount >= 0 && fits && candidate.every((word, index) => words[index] === word);
  });
  return path?.length;
}

/** Orca's `normalizeCommandPositionals`: the first command, in spec order, that takes the words. */
function findNormalizingCommand(
  words: readonly string[],
  catalog: CliCatalog,
): DispatchedCommand | undefined {
  for (const command of commandsInSpecOrder(catalog)) {
    const pathLength = matchedPathLength(command, words);
    if (pathLength !== undefined) {
      return { command, positionals: words.slice(pathLength) };
    }
  }
  return undefined;
}

/**
 * The command Orca dispatches for a call's words: the first command, in spec order, that takes
 * them as Orca's normalization does, and otherwise the longest prefix that names a command.
 *
 * @param words - The operation's name words, then the call's positionals.
 * @param catalog - The pinned CLI catalog; the checked-in one by default.
 * @returns The command and the words left over as its positionals, or `undefined` when no prefix
 *   names a command.
 * @example
 * resolveDispatchedCommand(["search", "flaky"])
 * // { command: <search>, positionals: ["flaky"] }
 */
export function resolveDispatchedCommand(
  words: readonly string[],
  catalog: CliCatalog = getCliCatalog(),
): DispatchedCommand | undefined {
  const normalized = findNormalizingCommand(words, catalog);
  if (normalized !== undefined) {
    return normalized;
  }
  const longest = findCommandPrefixes(words, catalog).at(-1);
  return longest === undefined
    ? undefined
    : { command: longest.command, positionals: words.slice(longest.pathLength) };
}

/** True for a positional name; false for the gap past a command that takes none. */
function isName(name: string | undefined): name is string {
  return name !== undefined;
}

/**
 * The flag each positional fills, as Orca maps them: in order, and every extra positional of a
 * variadic command to its last positional name.
 *
 * @param command - The command the positionals belong to.
 * @param count - How many positionals the call passes.
 * @returns One flag name per positional that has one, in order.
 */
export function positionalFlagNames(command: CliCommandEntry, count: number): string[] {
  const names = command.positionals;
  const last = names.length - 1;
  return Array.from({ length: count }, (_, index) => names[Math.min(index, last)]).filter(isName);
}
