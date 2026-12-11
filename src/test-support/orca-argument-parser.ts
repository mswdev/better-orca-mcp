/**
 * TEST SUPPORT ONLY: a copy of the Orca CLI's argument parsing rule, so smuggling tests can check
 * what Orca would read from the argument lists the CLI backend renders.
 *
 * Copied from `parseArgs` in `src/cli/arguments/args.ts` at the pinned commit (orca-pin.json),
 * with command specs left out: a token without `--` is a command word or positional; `--name=value`
 * is one flag whatever the value holds (global switches read `false` as off); a bare `--name` is
 * `true` when it is a boolean flag or the next token is missing or starts with `--`, and otherwise
 * takes the next token as its value; the last occurrence of a flag wins. There is no `--`
 * terminator.
 */

/** Orca's global switches (`LOCAL_COMMAND_FLAGS`): `--json=false` turns `json` off. */
const GLOBAL_SWITCHES: ReadonlySet<string> = new Set(["help", "json"]);
const FLAG_PREFIX = "--";

/** What Orca's parser reads from an argument list. */
export interface OrcaParsedArgs {
  /** Every non-flag token, in order: command words, then positionals. */
  readonly commandPath: readonly string[];
  /** Flags by name; `true` for a bare switch. */
  readonly flags: ReadonlyMap<string, string | true>;
}

/**
 * Parses an argument list the way the Orca CLI does.
 *
 * @param argv - Arguments after the program name.
 * @param booleanFlags - Flags Orca treats as switches (never taking the next token).
 * @returns The command path and the flags Orca would see.
 */
export function parseLikeOrca(
  argv: readonly string[],
  booleanFlags: ReadonlySet<string> = new Set(),
): OrcaParsedArgs {
  const commandPath: string[] = [];
  const flags = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (!token.startsWith(FLAG_PREFIX)) {
      commandPath.push(token);
      continue;
    }
    const assignment = token.slice(FLAG_PREFIX.length);
    const equalsIndex = assignment.indexOf("=");
    if (equalsIndex !== -1) {
      setFlag(flags, assignment.slice(0, equalsIndex), assignment.slice(equalsIndex + 1));
      continue;
    }
    const next = argv[index + 1];
    if (booleanFlags.has(assignment) || next === undefined || next.startsWith(FLAG_PREFIX)) {
      flags.set(assignment, true);
      continue;
    }
    flags.set(assignment, next);
    index += 1;
  }
  return { commandPath, flags };
}

/** Sets a valued flag; for a global switch only `false` turns it off. */
function setFlag(flags: Map<string, string | true>, name: string, value: string): void {
  if (!GLOBAL_SWITCHES.has(name)) {
    flags.set(name, value);
    return;
  }
  if (value === "false") {
    flags.delete(name);
    return;
  }
  flags.set(name, true);
}
