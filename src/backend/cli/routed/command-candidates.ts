import type { OperationAddress } from "../../../catalog/operation.js";

/** A word Orca could read as part of a command path. */
const COMMAND_WORD_PATTERN = /^[a-z][a-z0-9-]*$/;
const WORD_SEPARATOR = " ";

/**
 * The command paths Orca might dispatch for an operation and its positionals.
 *
 * Orca reads every leading non-flag token as a possible command word and dispatches the longest
 * path that names a command (`validateCommandAndFlags` in `src/cli/arguments/args.ts`, pinned
 * commit). So `cli:worktree` with the positional `ps` runs `worktree ps`, and `cli:mcp` with
 * `stdio-bridge` reaches Orca's pre-parser branch (`src/cli/index.ts:15`). Every check keyed on a
 * command therefore runs against each of these candidates, not only the operation's name.
 *
 * @param operation - A `cli:` operation.
 * @param positionals - Its positional arguments.
 * @returns Every prefix of the operation's words followed by the leading command-shaped
 *   positionals, shortest first; for example `["worktree", "worktree ps"]`.
 */
export function commandCandidates(
  operation: OperationAddress,
  positionals: readonly string[],
): readonly string[] {
  const words = operation.name.split(WORD_SEPARATOR);
  for (const positional of positionals) {
    if (!COMMAND_WORD_PATTERN.test(positional)) {
      break;
    }
    words.push(positional);
  }
  return words.map((_, index) => words.slice(0, index + 1).join(WORD_SEPARATOR));
}
