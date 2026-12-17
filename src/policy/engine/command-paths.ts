import type { BackendArgs } from "../../backend/request.js";
import {
  type DispatchedCommand,
  resolveDispatchedCommand,
} from "../../catalog/arguments/positional-resolution.js";
import type { CliCatalog } from "../../catalog/cli-catalog.js";
import { isValidOperationAddress, type OperationAddress } from "../../catalog/operation.js";

/** What separates the words of a command name. */
const WORD_SEPARATOR = " ";

/** Orca reads every argument that starts with this as a flag, and has no end-of-options marker. */
export const ORCA_FLAG_PREFIX = "--";

/**
 * Whether any positional argument would be read by Orca as a flag rather than as a positional
 * argument (`parseArgs` in `src/cli/arguments/args.ts`, pinned commit). Such an argument could
 * carry a flag the caller may not set, or hide a command word from {@link listCommandPaths}.
 *
 * @param args - The call's arguments.
 * @returns True when a CLI positional argument starts with `--`.
 */
export function hasFlagLikePositional(args: BackendArgs): boolean {
  return args.kind === "cli" && args.positionals.some((word) => word.startsWith(ORCA_FLAG_PREFIX));
}

/**
 * Lists every operation a call could run.
 *
 * Orca's CLI reads every argument that is not a flag as part of the command path, and only then
 * matches the path against its commands (`parseArgs` in `src/cli/arguments/args.ts`, pinned
 * commit). So `cli:auth` with the positional argument `login` runs `auth login`. The gate weighs
 * the operation's own name and that name extended by each leading positional argument in turn.
 * Extension stops at the first argument that cannot be a command word, because no command path
 * can contain it, and at the longest name a command path can have.
 *
 * The list is exact when Orca's command path is the operation's words followed by the positional
 * arguments: no positional argument starts with `--` (the gate refuses those, see
 * {@link hasFlagLikePositional}), and the CLI backend places flags so that none consumes a
 * positional argument and no flag value joins the path.
 *
 * @param operation - The operation the caller named.
 * @param args - The call's arguments, when known.
 * @returns The operation itself first, then each longer CLI command path, shortest first. An RPC
 *   call, or a call without arguments, gives the operation alone.
 * @example
 * listCommandPaths(parseOperationAddress("cli:auth"), { kind: "cli", positionals: ["login"], flags: {} })
 * // → cli:auth, cli:auth login
 */
export function listCommandPaths(
  operation: OperationAddress,
  args: BackendArgs | undefined,
): OperationAddress[] {
  const paths = [operation];
  if (operation.surface !== "cli" || args?.kind !== "cli") {
    return paths;
  }
  let name = operation.name;
  for (const word of args.positionals) {
    name = `${name} ${word}`;
    const longer: OperationAddress = { surface: "cli", name };
    if (!isValidOperationAddress(longer)) {
      return paths;
    }
    paths.push(longer);
  }
  return paths;
}

/**
 * Every spelling of each path: the path itself and, for a command the pinned catalog has, its
 * canonical name and every alias. Orca runs an alias exactly as its command (`findCommand`), so
 * an operator's deny pattern on one spelling must stop them all: a pattern on `cli:worktree rm`
 * stops `cli:worktree remove`, and the reverse.
 *
 * @param paths - Command paths, from {@link listCommandPaths}.
 * @param catalog - The pinned CLI catalog.
 * @returns The paths and their other spellings, each spelling once, in a fixed order.
 */
export function withEverySpelling(
  paths: readonly OperationAddress[],
  catalog: CliCatalog,
): OperationAddress[] {
  const names = new Map<string, OperationAddress>();
  for (const path of paths) {
    const command = path.surface === "cli" ? catalog.findCommand(path.name) : undefined;
    const spellings = command === undefined ? [] : [command.name, ...command.aliases];
    names.set(`${path.surface}:${path.name}`, path);
    for (const name of spellings) {
      names.set(`cli:${name}`, { surface: "cli", name });
    }
  }
  return [...names.values()];
}

/**
 * The command a `cli:` operation's name folds positionals into: the name is not itself a command
 * or alias of the catalog, but a proper prefix of its words is one, and Orca runs that command with
 * the name's other words as its first positionals (`resolveDispatchedCommand`). The policy gate
 * refuses such a spelling, and decides on the command when it is asked about one.
 *
 * @param operation - The operation the caller named.
 * @param catalog - The pinned CLI catalog.
 * @returns The command and the name's words after it, or `undefined` for an `rpc:` operation, a
 *   name that is a command, and a name no prefix of which is one.
 * @example
 * findFoldedCommand(parseOperationAddress("cli:search flaky"), catalog)
 * // { command: <search>, positionals: ["flaky"] }
 */
export function findFoldedCommand(
  operation: OperationAddress,
  catalog: CliCatalog,
): DispatchedCommand | undefined {
  if (operation.surface !== "cli" || catalog.findCommand(operation.name) !== undefined) {
    return undefined;
  }
  return resolveDispatchedCommand(operation.name.split(WORD_SEPARATOR), catalog);
}
