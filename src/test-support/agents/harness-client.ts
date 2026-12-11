/**
 * TEST SUPPORT ONLY: runs Orca CLI commands against the paired harness server and keeps what a
 * test needs to assert on: the parsed `--json` envelope and the exit code. Built on the harness
 * runner in `../orca-cli.ts`, so it runs only inside the runner container.
 */
import {
  commandPath,
  HARNESS_ENVIRONMENT_NAME,
  OrcaCliHarnessError,
  type OrcaCliOptions,
  type OrcaEnvelope,
  runOrcaCli,
} from "../orca-cli.js";

/** One CLI answer from the harness server. */
export interface HarnessAnswer<Result = unknown> {
  /** The arguments the test passed, without the harness's own `--environment` and `--json`. */
  args: readonly string[];
  exitCode: number | null;
  envelope: OrcaEnvelope<Result>;
  /** Standard error, already redacted; Orca prints an `error:` line here on some failures. */
  stderr: string;
}

/**
 * Runs one command on the paired harness server with `--json`.
 *
 * @param args - CLI arguments without `--environment` or `--json`.
 * @param options - Secrets to redact and a timeout.
 * @returns The envelope, exit code and standard error.
 * @throws OrcaCliHarnessError when the CLI printed no JSON.
 */
export async function onHarness<Result = unknown>(
  args: readonly string[],
  options: OrcaCliOptions = {},
): Promise<HarnessAnswer<Result>> {
  const run = await runOrcaCli([...args, "--environment", HARNESS_ENVIRONMENT_NAME, "--json"], {
    ...options,
  });
  return {
    args,
    exitCode: run.exitCode,
    envelope: parseEnvelope<Result>(args, run.stdout),
    stderr: run.stderr,
  };
}

/**
 * Runs one command that must succeed, and returns its result.
 *
 * @param args - CLI arguments without `--environment` or `--json`.
 * @param options - Secrets to redact and a timeout.
 * @returns The envelope's `result`.
 * @throws OrcaCliHarnessError naming the command and Orca's error code when it fails.
 */
export async function resultOf<Result>(
  args: readonly string[],
  options: OrcaCliOptions = {},
): Promise<Result> {
  const answer = await onHarness<Result>(args, options);
  return requireResult(answer);
}

/**
 * The result of an answer that must have succeeded.
 *
 * @param answer - One CLI answer.
 * @returns Its `result`.
 * @throws OrcaCliHarnessError naming the command and Orca's error code when it failed.
 */
export function requireResult<Result>(answer: HarnessAnswer<Result>): Result {
  const { envelope } = answer;
  if (!envelope.ok || envelope.result === undefined) {
    const code = envelope.error?.code ?? "no result";
    throw new OrcaCliHarnessError(`orca ${commandPath(answer.args)} failed: ${code}`);
  }
  return envelope.result;
}

/** Parses standard output as an envelope; never quotes it, since it could echo an argument. */
function parseEnvelope<Result>(args: readonly string[], stdout: string): OrcaEnvelope<Result> {
  try {
    return JSON.parse(stdout) as OrcaEnvelope<Result>;
  } catch {
    throw new OrcaCliHarnessError(`orca ${commandPath(args)} printed no JSON`);
  }
}
