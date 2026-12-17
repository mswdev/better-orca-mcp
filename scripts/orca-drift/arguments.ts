/**
 * The bump's command line.
 */
import { parseArgs } from "node:util";

/** How to run the bump, printed with `--help` and after a wrong argument. */
export const USAGE = `Usage: npm run orca-drift -- [--dry-run] [--release <tag>] [--report <file>]

Moves orca-pin.json to Orca's latest release (or the one named), regenerates the vendored client
and the catalogs with their own scripts, and writes a report of what changed.

  --dry-run          write nothing outside a temporary folder; print the report and the folder
  --release <tag>    the release to move to, such as v1.4.312, instead of Orca's latest
  --report <file>    write the report to this file instead of printing it (not with --dry-run)
  --help             print this text`;

/** The parsed command line. */
export interface DriftArguments {
  readonly dryRun: boolean;
  /** The release as typed, or undefined for Orca's latest. */
  readonly release: string | undefined;
  /** Where to write the report, or undefined to print it. */
  readonly reportFile: string | undefined;
  readonly help: boolean;
}

/**
 * Parses the command line.
 *
 * @param argv - The arguments after the script's path.
 * @returns The parsed arguments.
 * @throws Error on an unknown option, a positional, a missing value, or `--report` with
 *   `--dry-run` (a dry run writes nothing outside its folder).
 */
export function parseDriftArguments(argv: readonly string[]): DriftArguments {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      "dry-run": { type: "boolean", default: false },
      release: { type: "string" },
      report: { type: "string" },
      help: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values["dry-run"] && values.report !== undefined) {
    throw new Error("--report writes outside the dry run's folder; a dry run prints its report.");
  }
  return {
    dryRun: values["dry-run"],
    release: values.release,
    reportFile: values.report,
    help: values.help,
  };
}
