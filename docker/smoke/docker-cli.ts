/**
 * Runs the Docker CLI with an argument array, never a shell string. Secrets reach a container
 * by variable name only (`-e NAME`, value taken from the Docker CLI's own environment), so no
 * secret ever appears in a process argument list.
 */
import { spawnSync } from "node:child_process";
import { SmokeFailure, tailLines } from "./report.js";

/** Longest an ordinary Docker command may run. */
const DEFAULT_TIMEOUT_MS = 60_000;
/** Enough for a full build log or a file listing of the image. */
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
/** Lines of a failed command's error output shown in the failure message. */
const FAILURE_TAIL_LINES = 20;

/** Outcome of one Docker command. */
export interface DockerResult {
  /** Exit status, or `null` when the command was killed. */
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Options for one Docker command. */
export interface DockerOptions {
  /** Text written to the command's standard input. */
  input?: string;
  /** Extra variables for the Docker CLI process; containers see only those named with `-e`. */
  environment?: Record<string, string>;
  /** Kill the command after this long. */
  timeoutMs?: number;
}

/**
 * Runs one Docker command and returns its outcome, whatever the exit status.
 *
 * @param args - Arguments after `docker`.
 * @param options - Standard input, extra environment and timeout.
 * @returns The exit status and captured output.
 * @throws SmokeFailure when Docker cannot be started at all. The message names the subcommand
 *   only, because Node's own spawn errors carry the full argument list.
 */
export function runDocker(args: readonly string[], options: DockerOptions = {}): DockerResult {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, ...options.environment },
    timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  if (result.error !== undefined) {
    const code = (result.error as NodeJS.ErrnoException).code ?? "unknown error";
    throw new SmokeFailure(`docker ${args[0]} could not run: ${code}`);
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * Runs one Docker command that must succeed and returns its trimmed standard output.
 *
 * @param args - Arguments after `docker`.
 * @param options - Standard input, extra environment and timeout.
 * @returns Standard output without surrounding whitespace.
 * @throws SmokeFailure naming the subcommand, the exit status and the end of its error output.
 */
export function dockerOutput(args: readonly string[], options: DockerOptions = {}): string {
  const result = runDocker(args, options);
  if (result.status !== 0) {
    throw new SmokeFailure(
      `docker ${args[0]} exited with ${result.status}:\n${tailLines(result.stderr, FAILURE_TAIL_LINES)}`,
    );
  }
  return result.stdout.trim();
}
