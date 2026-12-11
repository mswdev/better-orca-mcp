/**
 * TEST SUPPORT ONLY: a minimal Orca CLI runner for the container integration harness.
 * It is not the product's CLI backend and nothing in the product may import it (the layer test
 * enforces that). It refuses to run anywhere but the harness's runner container, so it can
 * never reach a real Orca.
 */
import { type ChildProcessByStdio, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { Readable } from "node:stream";
import { AMBIENT_SELECTION_VARIABLES } from "../backend/ambient-variables.js";
import {
  type RedactionLevel,
  redactContentText,
  redactLiteralValues,
  redactText,
} from "../redaction.js";

/** Set by the runner image; both must be present for any Orca command to run. */
export const RUNNER_SENTINEL_ENV = "BETTER_ORCA_MCP_INTEGRATION_RUNNER";
/** Created by the runner image; both must be present for any Orca command to run. */
export const RUNNER_SENTINEL_FILE = "/etc/better-orca-mcp-integration-runner";
/** Saved Orca environment name the harness pairs the runner under. */
export const HARNESS_ENVIRONMENT_NAME = "harness";

const DEFAULT_TIMEOUT_MS = 60_000;

/** Raw output of one CLI run, with every secret already redacted. */
export interface OrcaCliRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/** The parts of Orca's `--json` envelope the harness reads. */
export interface OrcaEnvelope<Result = unknown> {
  ok: boolean;
  result?: Result;
  error?: { code: string; message: string };
}

/** Options for one CLI run. */
export interface OrcaCliOptions {
  /** Values to redact from all output and error messages (pairing codes, tokens). */
  secrets?: readonly string[];
  /** Kill the process after this long. */
  timeoutMs?: number;
  /**
   * How hard to redact standard output: `strict` (the default) or `content`, for results a test
   * must read back unchanged, such as Orca's base64 JSON page cursors. Standard error and every
   * error message stay strict at both levels.
   */
  redaction?: RedactionLevel;
}

/** A harness CLI failure. Its message names the command path only, never argument values. */
export class OrcaCliHarnessError extends Error {}

/**
 * Throws unless running inside the harness runner container.
 *
 * @throws OrcaCliHarnessError outside the runner.
 */
export function assertInsideRunner(): void {
  if (process.env[RUNNER_SENTINEL_ENV] !== "1" || !existsSync(RUNNER_SENTINEL_FILE)) {
    throw new OrcaCliHarnessError("Orca commands run only inside the integration runner container");
  }
}

/**
 * Removes this run's own secrets, then everything the shared redactor recognises (pairing links,
 * credential flags and keys, registered secrets).
 *
 * @param text - Any text.
 * @param secrets - Values to hide; empty strings are ignored.
 * @returns The text with secrets replaced by the shared marker.
 */
export function redact(text: string, secrets: readonly string[]): string {
  return redactText(redactLiteralValues(text, secrets));
}

/**
 * Removes this run's own secrets, then what the shared redactor's content level recognises
 * (pairing links, registered secrets, base64 JSON that holds a credential). Page cursors survive.
 *
 * @param text - Result text read back from the CLI.
 * @param secrets - Values to hide; empty strings are ignored.
 * @returns The text with secrets replaced by the shared marker.
 */
export function redactContent(text: string, secrets: readonly string[]): string {
  return redactContentText(redactLiteralValues(text, secrets));
}

/**
 * The words of a command before its first flag, safe to put in a message.
 *
 * @param args - CLI arguments.
 * @returns For example `environment add` for `environment add --name x --pairing-code y`.
 */
export function commandPath(args: readonly string[]): string {
  const firstFlag = args.findIndex((argument) => argument.startsWith("-"));
  return args.slice(0, firstFlag < 0 ? args.length : firstFlag).join(" ");
}

/**
 * Runs the Orca CLI named by `ORCA_CLI_PATH` with an argument array (never a shell string).
 *
 * @param args - CLI arguments.
 * @param options - Secrets to redact and a timeout.
 * @returns Exit code and redacted output.
 * @throws OrcaCliHarnessError outside the runner, when the CLI path is unset, or on timeout.
 */
export async function runOrcaCli(
  args: readonly string[],
  options: OrcaCliOptions = {},
): Promise<OrcaCliRun> {
  assertInsideRunner();
  const run = await spawnCli(resolveCliPath(), args, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const secrets = options.secrets ?? [];
  if (run.timedOut) {
    throw new OrcaCliHarnessError(`orca ${commandPath(args)} timed out`);
  }
  const redactStdout = options.redaction === "content" ? redactContent : redact;
  return {
    exitCode: run.exitCode,
    stdout: redactStdout(run.stdout, secrets),
    stderr: redact(run.stderr, secrets),
  };
}

/**
 * Runs a CLI command with `--json` and parses its envelope.
 *
 * @param args - CLI arguments, without `--json`.
 * @param options - Secrets to redact and a timeout.
 * @returns The parsed envelope (successful or not).
 * @throws OrcaCliHarnessError when stdout is not JSON.
 */
export async function runOrcaJson<Result = unknown>(
  args: readonly string[],
  options: OrcaCliOptions = {},
): Promise<OrcaEnvelope<Result>> {
  const run = await runOrcaCli([...args, "--json"], options);
  try {
    return JSON.parse(run.stdout) as OrcaEnvelope<Result>;
  } catch {
    // Never include stdout or stderr: either could echo an argument such as a pairing code.
    throw new OrcaCliHarnessError(
      `orca ${commandPath(args)} printed no JSON (exit ${run.exitCode})`,
    );
  }
}

/** The absolute CLI path the harness sets, so a test can never fall back to a host `orca`. */
function resolveCliPath(): string {
  const cliPath = process.env.ORCA_CLI_PATH;
  if (cliPath === undefined || !isAbsolute(cliPath)) {
    throw new OrcaCliHarnessError("ORCA_CLI_PATH must name the Orca CLI by absolute path");
  }
  return cliPath;
}

/**
 * The child environment: the runner's own, minus every variable that could choose a target, a
 * host or a caller identity. The runner image sets `ORCA_USER_DATA_PATH` itself, as the backend will.
 */
function childEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const name of AMBIENT_SELECTION_VARIABLES) {
    delete environment[name];
  }
  return environment;
}

/** Output collected from a running CLI process. */
interface CollectedOutput {
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Spawns the CLI and collects its output, killing it at the timeout. */
function spawnCli(
  cliPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<OrcaCliRun & { timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cliPath, args, {
      env: childEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = collectOutput(child);
    const timer = setTimeout(() => {
      output.timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    // Build our own error: Node's spawn errors carry the full argv.
    child.on("error", () => reject(new OrcaCliHarnessError("the Orca CLI could not be started")));
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ ...output, exitCode });
    });
  });
}

/** Accumulates a child's stdout and stderr as UTF-8 text. */
function collectOutput(child: ChildProcessByStdio<null, Readable, Readable>): CollectedOutput {
  const output: CollectedOutput = { stdout: "", stderr: "", timedOut: false };
  child.stdout.on("data", (chunk: Buffer) => {
    output.stdout += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output.stderr += chunk.toString("utf8");
  });
  return output;
}
