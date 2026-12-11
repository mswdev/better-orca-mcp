/**
 * Detached server containers for phase 2: start one with its port published on loopback, wait for
 * Docker's own health status, read its logs, and stop it.
 */
import { setTimeout as delay } from "node:timers/promises";
import { dockerOutput, runDocker } from "./docker-cli.js";
import { expectThat, SmokeFailure, tailLines } from "./report.js";
import type { SmokeRun } from "./resources.js";

/** The port the image's server listens on. */
const CONTAINER_PORT = "3000/tcp";
/** The start period is 30 s with a probe every 2 s; allow it all and some. */
const HEALTHY_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;
const MILLISECONDS_PER_SECOND = 1_000;
/** `docker stop` waits this long before it kills; a clean shutdown must not need it. */
const STOP_GRACE_SECONDS = 10;
/** A clean shutdown on SIGTERM finishes well within this. */
const PROMPT_STOP_MS = 5_000;
/** Lines of server log shown when the server stops unexpectedly. */
const LOG_TAIL_LINES = 30;

/** How one server container is started. */
export interface ServerLaunch {
  /** Ordinary `-e NAME=value` variables. */
  variables: Record<string, string>;
  /** Secret variables, passed by name only and read from the Docker CLI's own environment. */
  secrets: Record<string, string>;
}

/** The parts of `docker inspect .State` the checks read. */
interface ContainerState {
  Running: boolean;
  ExitCode: number;
  Health?: { Status: string; Log?: Array<{ Output: string }> };
}

/**
 * Starts a detached server container with its port published on a random loopback port. Secret
 * values never appear in the Docker command line.
 *
 * @param run - The smoke run whose image and label are used.
 * @param launch - Ordinary and secret variables.
 * @returns The container id.
 */
export function startServer(run: SmokeRun, launch: ServerLaunch): string {
  const args = [
    "run",
    "--detach",
    ...run.labelArguments(),
    "--publish",
    `127.0.0.1::${CONTAINER_PORT}`,
  ];
  for (const [name, value] of Object.entries(launch.variables)) {
    args.push("--env", `${name}=${value}`);
  }
  for (const name of Object.keys(launch.secrets)) {
    args.push("--env", name);
  }
  args.push(run.imageTag);
  return dockerOutput(args, { environment: launch.secrets });
}

/** Reads the container's state. */
function containerState(container: string): ContainerState {
  return JSON.parse(dockerOutput(["inspect", "--format", "{{json .State}}", container]));
}

/**
 * Waits for Docker's own health status to become healthy; fails fast if the server exits.
 *
 * @param container - The container id.
 * @returns How long it took.
 * @throws SmokeFailure with the log tail if the server exits, or the last probe line on timeout.
 */
export async function waitForHealthy(container: string): Promise<string> {
  const started = Date.now();
  let state = containerState(container);
  while (Date.now() - started < HEALTHY_TIMEOUT_MS) {
    if (state.Health?.Status === "healthy") {
      return `after ${Math.round((Date.now() - started) / MILLISECONDS_PER_SECOND)} s`;
    }
    const logs = tailLines(containerLogs(container), LOG_TAIL_LINES);
    expectThat(state.Running, `the server exited with ${state.ExitCode}:\n${logs}`);
    await delay(POLL_INTERVAL_MS);
    state = containerState(container);
  }
  const lastProbe = state.Health?.Log?.at(-1)?.Output.trim() ?? "no probe ran";
  throw new SmokeFailure(`not healthy after ${HEALTHY_TIMEOUT_MS} ms; last probe: ${lastProbe}`);
}

/**
 * The server's whole output, both streams.
 *
 * @param container - The container id.
 * @returns Standard output followed by standard error.
 */
export function containerLogs(container: string): string {
  const logs = runDocker(["logs", container]);
  return `${logs.stdout}${logs.stderr}`;
}

/**
 * The loopback host port Docker published for the server's port.
 *
 * @param container - The container id.
 * @returns The host port.
 */
export function publishedPort(container: string): number {
  const [firstBinding] = dockerOutput(["port", container, CONTAINER_PORT]).split("\n");
  return Number(firstBinding.slice(firstBinding.lastIndexOf(":") + 1));
}

/**
 * SIGTERM reaches the server through tini, and it shuts down cleanly well before the kill.
 *
 * @param container - The container id.
 * @returns How long `docker stop` took.
 * @throws SmokeFailure when it was slow or the exit code is not 0.
 */
export function checkStopsPromptly(container: string): string {
  const started = Date.now();
  dockerOutput(["stop", "--time", String(STOP_GRACE_SECONDS), container]);
  const elapsed = Date.now() - started;
  const state = containerState(container);
  expectThat(elapsed < PROMPT_STOP_MS, `docker stop took ${elapsed} ms`);
  expectThat(state.ExitCode === 0, `the server exited with ${state.ExitCode}, expected 0`);
  return `${elapsed} ms, exit 0`;
}
