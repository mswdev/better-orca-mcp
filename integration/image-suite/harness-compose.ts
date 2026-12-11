/**
 * Runs on the host: Docker Compose for the harness project, with the image profile enabled,
 * through the smoke test's argument-array Docker runner. Secrets reach a command only on its
 * standard input, never in its argument list.
 */
import { fileURLToPath } from "node:url";
import {
  type DockerOptions,
  type DockerResult,
  dockerOutput,
  runDocker,
} from "../../docker/smoke/docker-cli.js";

/** The harness's compose file. */
const COMPOSE_FILE = fileURLToPath(new URL("../compose.yaml", import.meta.url));
/** The default project name, as `run.sh` uses it. */
const DEFAULT_PROJECT = "better-orca-mcp-integration";

/** The compose project to drive, as `run.sh` names it. */
export interface ComposeSettings {
  /** `BETTER_ORCA_MCP_HARNESS_PROJECT`, or the harness's default. */
  readonly project: string;
  /** The build-arguments file `run.sh` wrote. */
  readonly envFile: string;
}

/**
 * Reads the settings `run.sh image` passes in its environment.
 *
 * @returns The project and the env file.
 * @throws Error when `IMAGE_SUITE_ENV_FILE` is not set (the driver runs only from `run.sh`).
 */
export function composeSettingsFromEnvironment(): ComposeSettings {
  const envFile = process.env.IMAGE_SUITE_ENV_FILE;
  if (envFile === undefined || envFile === "") {
    throw new Error(
      "IMAGE_SUITE_ENV_FILE is not set: run the image suite with `sh integration/run.sh image`",
    );
  }
  return { project: process.env.BETTER_ORCA_MCP_HARNESS_PROJECT || DEFAULT_PROJECT, envFile };
}

/** `docker compose` for one harness project. */
export class HarnessCompose {
  /**
   * @param settings - The project and env file.
   */
  constructor(readonly settings: ComposeSettings) {}

  /**
   * Runs one compose command, whatever its exit status.
   *
   * @param args - Arguments after `docker compose ... --profile image`.
   * @param options - Standard input and timeout.
   * @returns The outcome.
   */
  run(args: readonly string[], options: DockerOptions = {}): DockerResult {
    return runDocker(this.composeArgs(args), options);
  }

  /**
   * Runs one compose command that must succeed.
   *
   * @param args - Arguments after `docker compose ... --profile image`.
   * @param options - Standard input and timeout.
   * @returns Its trimmed standard output.
   * @throws SmokeFailure naming the subcommand and the end of its error output.
   */
  output(args: readonly string[], options: DockerOptions = {}): string {
    return dockerOutput(this.composeArgs(args), options);
  }

  /** The whole argument list after `docker`. */
  private composeArgs(args: readonly string[]): string[] {
    const { project, envFile } = this.settings;
    return [
      "compose",
      "-p",
      project,
      "-f",
      COMPOSE_FILE,
      "--env-file",
      envFile,
      "--profile",
      "image",
      ...args,
    ];
  }
}
