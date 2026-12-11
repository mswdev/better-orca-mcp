import type { BackendArgs } from "../../backend/request.js";
import { isValidOperationAddress, type OperationAddress } from "../../catalog/operation.js";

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
