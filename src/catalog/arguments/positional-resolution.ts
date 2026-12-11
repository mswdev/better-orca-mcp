import type { CliCommandEntry } from "../catalog-entry.js";

/**
 * Which command Orca dispatches when a command's words are followed by positionals. A copy of
 * `normalizeCommandPositionals` in `src/cli/arguments/args.ts` at the pinned commit: Orca walks its
 * specs in registration order and takes the first one, among those with positionals or aliases,
 * whose path (or an alias path) is a prefix of the words and leaves no more positionals than the
 * spec takes. The first match wins, not the longest. With no match, the words are looked up whole.
 */

/** The path words of a command and of each alias, canonical first (Orca's `specPaths`). */
function pathsOf(command: CliCommandEntry): string[][] {
  return [command.name, ...command.aliases].map((path) => path.split(" "));
}

/** True when `path` is a prefix of `words` and leaves a positional count the command takes. */
function matchesPath(command: CliCommandEntry, path: readonly string[], words: readonly string[]) {
  const positionalCount = words.length - path.length;
  if (positionalCount < 0) {
    return false;
  }
  if (!command.variadicPositional && positionalCount > command.positionals.length) {
    return false;
  }
  return path.every((word, index) => words[index] === word);
}

/** True when Orca's normalization considers the command at all. */
function takesPart(command: CliCommandEntry): boolean {
  return command.positionals.length > 0 || command.aliases.length > 0;
}

/**
 * The canonical name of the command Orca would dispatch for a token list.
 *
 * @param commands - Every catalog command.
 * @param words - The command words followed by the positionals.
 * @returns The command's canonical name, or the words joined when no command takes them as
 *   positionals (Orca then looks the whole list up as a command path).
 */
export function resolveDispatchedCommand(
  commands: readonly CliCommandEntry[],
  words: readonly string[],
): string {
  const ordered = [...commands].sort((left, right) => left.order - right.order);
  const match = ordered
    .filter(takesPart)
    .find((command) => pathsOf(command).some((path) => matchesPath(command, path, words)));
  return match?.name ?? words.join(" ");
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
