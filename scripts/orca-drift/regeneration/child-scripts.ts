/**
 * Runs the repository's own scripts (and the catalog preview) as child processes inside the bump's
 * temporary copy of the repository. They are children, not imports, for two reasons: each script
 * takes the repository root from its own location and the pin from the copy's `orca-pin.json`, so
 * run from the copy it reads the new pin and writes only into the copy; and the catalog builder
 * executes code bundled from Orca's source, which gets an environment with no token in it.
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { GIT_ENVIRONMENT_ALLOW_LIST } from "../../fetch-orca-source/git-environment.js";
import { ORCA_SOURCE_DIR_ENV } from "../../fetch-orca-source/orca-checkout.js";

/** A script the bump runs, by what it does. */
export type DriftScript = "fetch-source" | "vendor" | "catalog" | "catalog-preview";

/** Each script's path in the repository. */
export const SCRIPT_PATHS: Readonly<Record<DriftScript, string>> = {
  "fetch-source": "scripts/fetch-orca-source/main.ts",
  vendor: "scripts/vendor-orca-client/main.ts",
  catalog: "scripts/build-catalog/main.ts",
  "catalog-preview": "scripts/orca-drift/regeneration/catalog-preview.ts",
};

/** The variables that name a temporary directory, on POSIX and on Windows. */
const TEMPORARY_VARIABLES = ["TMPDIR", "TEMP", "TMP"] as const;
/** How long one script may run: fetching Orca's source and bundling its code take minutes. */
const SCRIPT_TIMEOUT_MS = 20 * 60 * 1000;
/** The most output kept from one script, from its end, while it runs. */
const MAX_OUTPUT_CHARACTERS = 64 * 1024;
/** The most lines of a script's output kept for the report. */
const REPORTED_LINES = 40;

/** How one script run ended. */
export interface ScriptResult {
  readonly ok: boolean;
  /** The end of its standard output and error, machine paths replaced. */
  readonly output: string;
}

/** Runs the bump's scripts. */
export interface ScriptRunner {
  /**
   * Runs one script to its end.
   *
   * @param script - Which script.
   * @param args - Its arguments.
   * @returns How it ended; never throws for a script that fails.
   */
  run(script: DriftScript, args?: readonly string[]): Promise<ScriptResult>;
}

/** A path that names this machine, and the words that replace it in output. */
export interface MachinePath {
  readonly path: string;
  readonly placeholder: string;
}

/** Where the scripts run. */
export interface ScriptContext {
  /** The temporary copy of the repository. */
  readonly repository: string;
  /** Where the Orca checkout at the new pin is, or is fetched to. */
  readonly orcaSource: string;
  /** The scripts' temporary directory. */
  readonly temporary: string;
  /** Paths to remove from their output. */
  readonly machinePaths: readonly MachinePath[];
}

/**
 * The environment of a script: the allow-list the scripts already give git (system paths, home,
 * proxy and certificate variables), a temporary directory of the bump's own and the Orca checkout
 * to use. Nothing else passes, so no token reaches code built from Orca's source.
 *
 * @param source - The variables to pick from.
 * @param context - Where the scripts run.
 * @returns A new environment.
 */
export function childEnvironment(
  source: NodeJS.ProcessEnv,
  context: ScriptContext,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const name of GIT_ENVIRONMENT_ALLOW_LIST) {
    if (source[name] !== undefined) {
      environment[name] = source[name];
    }
  }
  for (const name of TEMPORARY_VARIABLES) {
    environment[name] = context.temporary;
  }
  environment[ORCA_SOURCE_DIR_ENV] = context.orcaSource;
  return environment;
}

/**
 * Replaces every path that names this machine with its placeholder, longest path first so a path
 * inside another is replaced whole.
 *
 * @param text - Output to clean.
 * @param paths - The paths and their placeholders.
 * @returns The text with no machine path left.
 */
export function scrubMachinePaths(text: string, paths: readonly MachinePath[]): string {
  const ordered = [...paths]
    .filter((entry) => entry.path.length > 1)
    .sort((left, right) => right.path.length - left.path.length);
  return ordered.reduce((result, entry) => result.replaceAll(entry.path, entry.placeholder), text);
}

/**
 * The last lines of a text, without trailing blank lines.
 *
 * @param text - The text.
 * @param count - How many lines to keep.
 * @returns At most `count` lines.
 */
export function lastLines(text: string, count: number): string {
  return text.trimEnd().split(/\r?\n/).slice(-count).join("\n");
}

/** {@link ScriptRunner} that starts each script with this Node and the `tsx` loader. */
export class NodeScriptRunner implements ScriptRunner {
  /**
   * @param context - Where the scripts run.
   */
  constructor(private readonly context: ScriptContext) {}

  /** @inheritdoc */
  run(script: DriftScript, args: readonly string[] = []): Promise<ScriptResult> {
    const { repository } = this.context;
    const child = spawn(
      process.execPath,
      ["--import", "tsx", join(repository, SCRIPT_PATHS[script]), ...args],
      {
        cwd: repository,
        env: childEnvironment(process.env, this.context),
        stdio: ["ignore", "pipe", "pipe"],
        timeout: SCRIPT_TIMEOUT_MS,
      },
    );
    let output = "";
    const keep = (chunk: Buffer) => {
      output = `${output}${chunk.toString("utf8")}`.slice(-MAX_OUTPUT_CHARACTERS);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    return new Promise((resolve) => {
      // Node's own spawn error repeats the command line; the report says only that it failed.
      child.on("error", () => resolve({ ok: false, output: "The script could not be started." }));
      child.on("close", (code, signal) => {
        // A script past SCRIPT_TIMEOUT_MS is stopped with a signal and prints nothing about it.
        const stopped = signal === null ? "" : `\n(stopped with ${signal})`;
        resolve({ ok: code === 0, output: this.clean(`${output}${stopped}`) });
      });
    });
  }

  /** The end of a script's output, with machine paths replaced. */
  private clean(output: string): string {
    return scrubMachinePaths(lastLines(output, REPORTED_LINES), this.context.machinePaths);
  }
}
