/**
 * Builds the image under test and runs one-off containers from it.
 */
import { type BuildInputs, buildArguments, REPOSITORY_ROOT } from "../build-inputs.js";
import { type DockerOptions, type DockerResult, dockerOutput, runDocker } from "./docker-cli.js";
import { expectThat, SmokeFailure, tailLines } from "./report.js";
import type { SmokeRun } from "./resources.js";

/** A cold build downloads the Orca tarball and npm packages. */
const BUILD_TIMEOUT_MS = 20 * 60 * 1000;
/** Lines of a failed build's log shown in the failure message. */
const BUILD_FAILURE_TAIL_LINES = 40;
/** Lines of a failed one-off container's error output shown in the failure message. */
const ONE_OFF_FAILURE_TAIL_LINES = 20;

/** The parts of `docker image inspect` the smoke test reads. */
export interface ImageDetails {
  Size: number;
  Architecture: string;
  Config: {
    User: string;
    Env: string[] | null;
    Labels: Record<string, string> | null;
    Entrypoint: string[] | null;
    Healthcheck?: { Test: string[] };
  };
}

/** A one-off container: `docker run --rm` with an optional entrypoint and environment. */
export interface OneOffRun {
  /** Program to run instead of the image's entrypoint. */
  entrypoint?: string;
  /** User to run as instead of the image's own, as `uid:gid`. */
  user?: string;
  /** Working directory instead of the image's own. */
  workdir?: string;
  /** Arguments after the image name. */
  command?: string[];
  /** `-e NAME=value` pairs; never secrets. */
  variables?: Record<string, string>;
  /** Text for the container's standard input. */
  input?: string;
  /** Kill the container's client after this long. */
  timeoutMs?: number;
}

/**
 * The Docker daemon's own platform, which the image is built for.
 *
 * @returns A platform such as `linux/amd64`.
 */
export function hostPlatform(): string {
  return `linux/${dockerOutput(["version", "--format", "{{.Server.Arch}}"])}`;
}

/**
 * Builds the image for the host platform and loads it into the local image store.
 *
 * @param run - The smoke run whose tag the image gets.
 * @param inputs - Package version and Orca pin, passed as build arguments.
 * @param platform - Target platform.
 * @throws SmokeFailure with the end of the build log when the build fails.
 */
export function buildImage(run: SmokeRun, inputs: BuildInputs, platform: string): void {
  const args = ["buildx", "build", "--load", "--progress=plain", "--platform", platform];
  for (const [name, value] of Object.entries(buildArguments(inputs))) {
    args.push("--build-arg", `${name}=${value}`);
  }
  args.push("--tag", run.imageTag, REPOSITORY_ROOT);
  const result = runDocker(args, { timeoutMs: BUILD_TIMEOUT_MS });
  if (result.status !== 0) {
    throw new SmokeFailure(`build failed:\n${tailLines(result.stderr, BUILD_FAILURE_TAIL_LINES)}`);
  }
}

/**
 * Reads the image's configuration.
 *
 * @param run - The smoke run whose image is inspected.
 * @returns The inspected details.
 */
export function inspectImage(run: SmokeRun): ImageDetails {
  const [details] = JSON.parse(dockerOutput(["image", "inspect", run.imageTag])) as ImageDetails[];
  return details;
}

/**
 * Fails unless the built image is for the platform it was built for, so a run on an arm64 host
 * cannot pass by checking an amd64 image, or the other way round.
 *
 * @param run - The smoke run whose image is checked.
 * @param platform - The platform it was built for, as `linux/<architecture>`.
 * @returns The image's architecture.
 * @throws SmokeFailure when the image is for another architecture.
 */
export function checkArchitecture(run: SmokeRun, platform: string): string {
  const { Architecture } = inspectImage(run);
  expectThat(
    `linux/${Architecture}` === platform,
    `the image is for ${Architecture}, not ${platform}`,
  );
  return Architecture;
}

/**
 * Reads one variable of the image's configured environment.
 *
 * @param details - The inspected image.
 * @param name - Variable name.
 * @returns Its value, or `undefined` when the image does not set it.
 */
export function imageVariable(details: ImageDetails, name: string): string | undefined {
  const entry = (details.Config.Env ?? []).find((item) => item.startsWith(`${name}=`));
  return entry?.slice(name.length + 1);
}

/**
 * Runs a one-off container from the image and returns its outcome, whatever the exit status.
 *
 * @param run - The smoke run whose image and label are used.
 * @param oneOff - Entrypoint, command, environment, input and timeout.
 * @returns The container's exit status and output.
 */
export function runOneOff(run: SmokeRun, oneOff: OneOffRun): DockerResult {
  const args = ["run", "--rm", ...run.labelArguments()];
  if (oneOff.input !== undefined) {
    args.push("--interactive");
  }
  if (oneOff.entrypoint !== undefined) {
    args.push("--entrypoint", oneOff.entrypoint);
  }
  if (oneOff.user !== undefined) {
    args.push("--user", oneOff.user);
  }
  if (oneOff.workdir !== undefined) {
    args.push("--workdir", oneOff.workdir);
  }
  for (const [name, value] of Object.entries(oneOff.variables ?? {})) {
    args.push("--env", `${name}=${value}`);
  }
  args.push(run.imageTag, ...(oneOff.command ?? []));
  const options: DockerOptions = { input: oneOff.input, timeoutMs: oneOff.timeoutMs };
  return runDocker(args, options);
}

/**
 * Runs a one-off container that must exit 0 and returns its trimmed standard output.
 *
 * @param run - The smoke run whose image and label are used.
 * @param oneOff - Entrypoint, command, environment, input and timeout.
 * @returns Standard output without surrounding whitespace.
 * @throws SmokeFailure with the exit status and the end of the container's error output.
 */
export function oneOffOutput(run: SmokeRun, oneOff: OneOffRun): string {
  const result = runOneOff(run, oneOff);
  if (result.status !== 0) {
    throw new SmokeFailure(
      `container exited with ${result.status}:\n${tailLines(result.stderr, ONE_OFF_FAILURE_TAIL_LINES)}`,
    );
  }
  return result.stdout.trim();
}
