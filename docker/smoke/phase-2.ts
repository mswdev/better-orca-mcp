/**
 * Phase 2: checks that need the HTTP transport. The server runs as a detached container with its
 * port published on loopback only, first with a fake bearer token and then in the explicit
 * unauthenticated mode.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import {
  DATA_DIRECTORY_MODE,
  DATA_FILE_MODE,
  DATA_SUBDIRECTORIES,
} from "../../src/config/data-layout.js";
import { registerSecretValues } from "../../src/redaction.js";
import { dockerOutput, runDocker } from "./docker-cli.js";
import { initializeRequest, postMcp, readJsonRpc } from "./http.js";
import { SERVER_UID } from "./phase-1.js";
import { check, expectThat, printSection, SmokeFailure, tailLines } from "./report.js";
import type { SmokeRun } from "./resources.js";

/** The port the image's server listens on. */
const CONTAINER_PORT = "3000/tcp";
/** Random bytes in the fake token: 64 hex characters, above the 32-character minimum. */
const TOKEN_BYTES = 32;
/** Every server container accepts these Host values (DNS-rebinding protection). */
const COMMON_VARIABLES = { MCP_HTTP_ALLOWED_HOSTS: "127.0.0.1,localhost" };
/** The start period is 30 s with a probe every 2 s; allow it all and some. */
const HEALTHY_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 1_000;
const MILLISECONDS_PER_SECOND = 1_000;
/** `docker stop` waits this long before it kills; a clean shutdown must not need it. */
const STOP_GRACE_SECONDS = 10;
/** A clean shutdown on SIGTERM finishes well within this. */
const PROMPT_STOP_MS = 5_000;
const STATUS_OK = 200;
const STATUS_UNAUTHORIZED = 401;
const SERVER_NAME = "better-orca-mcp";
/** Lines of server log shown when the server stops unexpectedly. */
const LOG_TAIL_LINES = 30;
/** Modes from the data layout contract, in the octal form `stat` and `find` use. */
const OCTAL = 8;
const DIRECTORY_MODE = DATA_DIRECTORY_MODE.toString(OCTAL);
const FILE_MODE = DATA_FILE_MODE.toString(OCTAL);
const PROCESS_USERS_URL = new URL("./in-container/process-users.mjs", import.meta.url);
/** PID 1 and the server process, as the image's entrypoint starts them. */
const INIT_COMMAND = "/usr/bin/tini --";
const SERVER_COMMAND = "node /app/dist/index.js";

/** How one server container is started. */
interface ServerLaunch {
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
 * Runs every phase 2 check, stopping at the first failure.
 *
 * @param run - The smoke run whose image is tested.
 * @throws SmokeFailure from the first failing check.
 */
export async function runPhaseTwo(run: SmokeRun): Promise<void> {
  printSection("Phase 2: the HTTP transport");
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  registerSecretValues([token]);
  const locked = startServer(run, {
    variables: COMMON_VARIABLES,
    secrets: { MCP_HTTP_BEARER_TOKEN: token },
  });
  await check("starts with a fake bearer token and becomes healthy", () => waitForHealthy(locked));
  const port = publishedPort(locked);
  await check("anonymous POST /mcp answers 401 with a challenge", () =>
    checkAnonymousRefused(port),
  );
  await check("authenticated MCP initialize succeeds", () => checkAuthenticated(port, token));
  await check("every process runs as the server user", () => checkProcessUsers(locked));
  await check("/data and its subdirectories are 0700, files 0600", () => checkDataModes(locked));
  await check("the token never appears in the logs", () => checkTokenNotLogged(locked, token));
  await check("docker stop ends it promptly with exit 0", () => checkStopsPromptly(locked));
  const openVariables = { ...COMMON_VARIABLES, MCP_HTTP_ALLOW_UNAUTHENTICATED: "true" };
  const open = startServer(run, { variables: openVariables, secrets: {} });
  await check("explicit unauthenticated mode becomes healthy", () => waitForHealthy(open));
  await check("docker stop ends that one promptly with exit 0", () => checkStopsPromptly(open));
}

/** Starts a detached server container with its port published on a random loopback port. */
function startServer(run: SmokeRun, launch: ServerLaunch): string {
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

/** Waits for Docker's own health status to become healthy; fails fast if the server exits. */
async function waitForHealthy(container: string): Promise<string> {
  const started = Date.now();
  let state = containerState(container);
  while (Date.now() - started < HEALTHY_TIMEOUT_MS) {
    if (state.Health?.Status === "healthy") {
      return `after ${Math.round((Date.now() - started) / MILLISECONDS_PER_SECOND)} s`;
    }
    expectThat(state.Running, `the server exited with ${state.ExitCode}:\n${logTail(container)}`);
    await delay(POLL_INTERVAL_MS);
    state = containerState(container);
  }
  const lastProbe = state.Health?.Log?.at(-1)?.Output.trim() ?? "no probe ran";
  throw new SmokeFailure(`not healthy after ${HEALTHY_TIMEOUT_MS} ms; last probe: ${lastProbe}`);
}

/** The end of the server's own output. */
function logTail(container: string): string {
  const logs = runDocker(["logs", "--tail", String(LOG_TAIL_LINES), container]);
  return tailLines(`${logs.stdout}${logs.stderr}`, LOG_TAIL_LINES);
}

/** The loopback host port Docker published for the server's port. */
function publishedPort(container: string): number {
  const [firstBinding] = dockerOutput(["port", container, CONTAINER_PORT]).split("\n");
  return Number(firstBinding.slice(firstBinding.lastIndexOf(":") + 1));
}

/** Up and locked: no credential, no access, and a challenge that tells the client what to send. */
async function checkAnonymousRefused(port: number): Promise<string> {
  const answer = await postMcp({ port, message: initializeRequest() });
  expectThat(answer.status === STATUS_UNAUTHORIZED, `answered ${answer.status}, expected 401`);
  expectThat(answer.headers.has("www-authenticate"), "the 401 has no WWW-Authenticate header");
  return `401, WWW-Authenticate: ${answer.headers.get("www-authenticate")?.split(" ")[0]}`;
}

/** The fake token opens the endpoint, and the server names itself in its answer. */
async function checkAuthenticated(port: number, token: string): Promise<string> {
  const answer = await postMcp({ port, message: initializeRequest(), token });
  expectThat(answer.status === STATUS_OK, `answered ${answer.status}, expected 200`);
  const response = readJsonRpc(answer) as { result?: { serverInfo?: { name?: string } } };
  const name = response.result?.serverInfo?.name;
  expectThat(name === SERVER_NAME, `the server calls itself "${name}", expected ${SERVER_NAME}`);
  return `serverInfo.name ${name}`;
}

/** tini, the server and anything they start run as the server user, with no UID kept as root. */
function checkProcessUsers(container: string): string {
  const output = dockerOutput(
    ["exec", "--interactive", container, "node", "--input-type=module", "-"],
    {
      input: readFileSync(PROCESS_USERS_URL, "utf8"),
    },
  );
  const processes = JSON.parse(output) as Array<{ name: string; uids: string[]; command: string }>;
  const strays = processes.filter((entry) => entry.uids.some((uid) => uid !== SERVER_UID));
  expectThat(
    strays.length === 0,
    `processes not running as ${SERVER_UID}: ${JSON.stringify(strays)}`,
  );
  const commands = processes.map((entry) => entry.command);
  expectThat(
    commands.some((command) => command.startsWith(INIT_COMMAND)),
    "tini is not running",
  );
  expectThat(
    commands.some((command) => command.endsWith(SERVER_COMMAND)),
    "the server is not running",
  );
  return `${processes.length} processes as UID ${SERVER_UID}`;
}

/** The server created its data layout with owner-only permissions, and nothing under it is wider. */
function checkDataModes(container: string): string {
  const subdirectories = Object.values(DATA_SUBDIRECTORIES).map((name) => `/data/${name}`);
  const directories = ["/data", ...subdirectories];
  const statArguments = ["stat", "--format", "%a %u %n", ...directories];
  const modes = dockerOutput(["exec", container, ...statArguments]).split("\n");
  const expected = `${DIRECTORY_MODE} ${SERVER_UID} `;
  const wrong = modes.filter((line) => !line.startsWith(expected));
  expectThat(
    wrong.length === 0,
    `expected mode ${DIRECTORY_MODE}, owner ${SERVER_UID}: ${wrong.join("; ")}`,
  );
  const looseEntries = findLooseDataEntries(container);
  expectThat(looseEntries === "", `entries under /data with other permissions:\n${looseEntries}`);
  return directories.join(", ");
}

/** Every directory under /data whose mode is not 0700, and every file whose mode is not 0600. */
function findLooseDataEntries(container: string): string {
  const looseDirectories = ["(", "-type", "d", "!", "-perm", DIRECTORY_MODE, ")"];
  const looseFiles = ["(", "-type", "f", "!", "-perm", FILE_MODE, ")"];
  return dockerOutput([
    "exec",
    container,
    "find",
    "/data",
    ...looseDirectories,
    "-o",
    ...looseFiles,
  ]);
}

/** The server never writes the bearer token to its output. */
function checkTokenNotLogged(container: string, token: string): string {
  const logs = runDocker(["logs", container]);
  const output = `${logs.stdout}${logs.stderr}`;
  expectThat(!output.includes(token), "the server's output contains the bearer token");
  return `${output.split("\n").length} log lines scanned`;
}

/** SIGTERM reaches the server through tini, and it shuts down cleanly well before the kill. */
function checkStopsPromptly(container: string): string {
  const started = Date.now();
  dockerOutput(["stop", "--time", String(STOP_GRACE_SECONDS), container]);
  const elapsed = Date.now() - started;
  const state = containerState(container);
  expectThat(elapsed < PROMPT_STOP_MS, `docker stop took ${elapsed} ms`);
  expectThat(state.ExitCode === 0, `the server exited with ${state.ExitCode}, expected 0`);
  return `${elapsed} ms, exit 0`;
}
