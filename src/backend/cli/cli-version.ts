/**
 * The Orca CLI's own release, from `<cli> --version`, for the `doctor` command and the
 * `orca://doctor` resource.
 *
 * This is NOT an Orca operation, and it does NOT pass the policy gate: it reaches no Orca runtime
 * and names no target. Orca answers `--version` before it reads any command, configuration or
 * connection (`runCliMain` in `src/cli/cli-main.ts:56` and `readOrcaCliVersion` in
 * `src/cli/cli-version.ts`, pinned commit). It is safe outside the gate because:
 * - the command line is fixed, the CLI and `--version` and nothing else, and no caller input of
 *   any kind reaches it;
 * - it runs with the scrubbed environment and the neutral working directory every CLI process
 *   of the backend gets (`buildChildEnvironment`, `neutralWorkingDirectory`);
 * - it has a short timeout ({@link CLI_VERSION_TIMEOUT_MS}) and bounded output
 *   ({@link MAX_CLI_VERSION_OUTPUT_BYTES});
 * - only an answer that is exactly a release version (`1.4.302`) is kept; anything else is
 *   `unreadable`, and the raw output is never returned, shown or logged;
 * - the reading, a failed one included, is kept for {@link CLI_VERSION_CACHE_MS}, so a client
 *   reading `orca://doctor` in a loop starts at most one process in that time.
 */
import { buildChildEnvironment } from "./child-environment.js";
import { neutralWorkingDirectory, resolveCliExecutable } from "./cli-executable.js";
import { type ProcessRunner, type ProcessRunResult, runProcess } from "./process-runner.js";

/** How long a reading is kept before the CLI is asked again: five minutes. */
export const CLI_VERSION_CACHE_MS = 5 * 60 * 1000;
/** How long `--version` may take before it counts as unreadable. */
export const CLI_VERSION_TIMEOUT_MS = 10_000;
/** The most output read from `--version`; a version is a dozen bytes. */
export const MAX_CLI_VERSION_OUTPUT_BYTES = 256;

/** The only argument the probe ever passes. */
const VERSION_FLAG = "--version";
/** A release version, as Orca prints it: `major.minor.patch`, digits only. */
const RELEASE_VERSION = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

/** What the CLI said about its version. */
export type CliVersionReading =
  /** The CLI ran and printed a release version. */
  | { readonly status: "found"; readonly version: string }
  /** The CLI ran, or may have, but did not print a release version in time. */
  | { readonly status: "unreadable" }
  /** The CLI could not be started: it is missing or not executable. */
  | { readonly status: "not_found" };

/** How a probe runs the CLI; injected so tests count the processes it starts. */
export interface CliVersionProbeOptions {
  /** The CLI to run (`resolveCliExecutable`). */
  readonly executable: string;
  /** The whole environment of the process (`buildChildEnvironment`). */
  readonly environment: Readonly<Record<string, string>>;
  /** Where the process starts (`neutralWorkingDirectory`). */
  readonly workingDirectory: string;
  /** Starts the process. */
  readonly runProcess: ProcessRunner;
  /** The current time in milliseconds. */
  readonly now: () => number;
}

/** A reading and when it was taken. */
interface CachedReading {
  readonly reading: Promise<CliVersionReading>;
  readonly takenAt: number;
}

/** Reads one CLI's version, at most once per {@link CLI_VERSION_CACHE_MS}. */
export class CliVersionProbe {
  private cached: CachedReading | undefined;

  /**
   * @param options - The CLI, its environment and directory, the process runner and a clock.
   */
  constructor(private readonly options: CliVersionProbeOptions) {}

  /**
   * The CLI's version: the cached reading while it is fresh, else a new one. Concurrent callers
   * share one process.
   *
   * @returns The reading. Never rejects.
   */
  read(): Promise<CliVersionReading> {
    const now = this.options.now();
    if (this.cached !== undefined && now - this.cached.takenAt < CLI_VERSION_CACHE_MS) {
      return this.cached.reading;
    }
    const reading = this.run();
    this.cached = { reading, takenAt: now };
    return reading;
  }

  /** Runs `<cli> --version` once and reads its answer. */
  private async run(): Promise<CliVersionReading> {
    try {
      const result = await this.options.runProcess({
        executable: this.options.executable,
        args: [VERSION_FLAG],
        environment: this.options.environment,
        workingDirectory: this.options.workingDirectory,
        timeoutMs: CLI_VERSION_TIMEOUT_MS,
        maxStdoutBytes: MAX_CLI_VERSION_OUTPUT_BYTES,
      });
      return readingFrom(result);
    } catch {
      // The runner promises not to throw; if one ever does, the version is simply unknown.
      return { status: "unreadable" };
    }
  }
}

/** The reading a finished run gives: a version only for a clean exit printing exactly one. */
function readingFrom(result: ProcessRunResult): CliVersionReading {
  if (result.outcome === "spawn_failed") {
    return { status: "not_found" };
  }
  const printed = result.stdout.trim();
  if (result.outcome !== "exited" || result.exitCode !== 0 || !RELEASE_VERSION.test(printed)) {
    return { status: "unreadable" };
  }
  return { status: "found", version: printed };
}

/** One probe per CLI executable, for the whole process. */
const sharedProbes = new Map<string, CliVersionProbe>();

/**
 * The process-wide probe for a CLI, so every reader (each MCP request, the `doctor` command)
 * shares one cache.
 *
 * @param cliPath - `ORCA_CLI_PATH`, or `undefined` for `orca` (`orca-ide` on Linux) on `PATH`.
 * @returns The probe for that CLI.
 */
export function sharedCliVersionProbe(cliPath: string | undefined): CliVersionProbe {
  const executable = resolveCliExecutable(cliPath);
  const existing = sharedProbes.get(executable);
  if (existing !== undefined) {
    return existing;
  }
  const probe = new CliVersionProbe({
    executable,
    // `--version` needs no Orca data directory, so none is passed.
    environment: buildChildEnvironment({ variables: process.env }),
    workingDirectory: neutralWorkingDirectory(),
    runProcess,
    now: Date.now,
  });
  sharedProbes.set(executable, probe);
  return probe;
}
