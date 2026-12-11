import type { CliCommandEntry } from "../catalog-entry.js";
import { findLocalPathFlags } from "../local-path-flags.js";
import { positionalFlagNames } from "./positional-resolution.js";

/** What the check reads of a call: which flags it passes and how many positionals. */
export interface LocalPathCall {
  /** The positionals after the command's own words, in order. Only their number is read. */
  readonly positionals: readonly unknown[];
  /** The flags, by name without `--`. Only the names are read. */
  readonly flags: Readonly<Record<string, unknown>>;
}

/**
 * The local-path flags one call of a command uses: every flag of `LOCAL_PATH_FLAGS` it passes, and
 * every one its positionals fill (Orca maps positionals to flags in order, so `drive upload a.txt`
 * fills `--path`). Such a call makes the CLI process open a path on the machine running this
 * server, whatever target it names.
 *
 * @param command - The command the call runs, canonical (as the catalog resolves it).
 * @param call - The call's flags and positionals.
 * @returns The local-path flags it uses, each once, in the order `LOCAL_PATH_FLAGS` lists them.
 * @example
 * findLocalPathUses(driveUpload, { positionals: ["a.txt"], flags: {} }) // ["path"]
 */
export function findLocalPathUses(command: CliCommandEntry, call: LocalPathCall): string[] {
  const filled = positionalFlagNames(command, call.positionals.length);
  const named = new Set([...Object.keys(call.flags), ...filled]);
  return findLocalPathFlags(command.name)
    .map((row) => row.flag)
    .filter((flag) => named.has(flag));
}
