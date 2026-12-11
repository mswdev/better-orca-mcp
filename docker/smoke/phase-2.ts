/**
 * Phase 2: checks that need the HTTP transport. Three server containers run in turn, each with its
 * port published on loopback only: the default configuration with a fake bearer token, an
 * allow-list that holds no loopback name, and the explicit unauthenticated mode.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  DATA_DIRECTORY_MODE,
  DATA_FILE_MODE,
  DATA_SUBDIRECTORIES,
} from "../../src/config/data-layout.js";
import { registerSecretValues } from "../../src/redaction.js";
import { dockerOutput, runDocker } from "./docker-cli.js";
import {
  type HttpAnswer,
  initializeRequest,
  type McpRequest,
  readJsonRpc,
  sendMcp,
} from "./http.js";
import { SERVER_UID } from "./phase-1.js";
import { check, expectThat, printSection } from "./report.js";
import type { SmokeRun } from "./resources.js";
import {
  checkStopsPromptly,
  containerLogs,
  publishedPort,
  startServer,
  waitForHealthy,
} from "./server-container.js";

/** Random bytes in a fake token: 64 hex characters, above the 32-character minimum. */
const TOKEN_BYTES = 32;
/** The only name on the second container's allow-list; no loopback name. */
const LISTED_HOST = "orca.example.com";
/** A name on no allow-list, as a DNS-rebinding page would send it. */
const FOREIGN_HOST = "rebind.example.net";
const STATUS_OK = 200;
const STATUS_UNAUTHORIZED = 401;
const STATUS_FORBIDDEN = 403;
const STATUS_METHOD_NOT_ALLOWED = 405;
const SERVER_NAME = "better-orca-mcp";
/** Modes from the data layout contract, in the octal form `stat` and `find` use. */
const OCTAL = 8;
const DIRECTORY_MODE = DATA_DIRECTORY_MODE.toString(OCTAL);
const FILE_MODE = DATA_FILE_MODE.toString(OCTAL);
const PROCESS_USERS_URL = new URL("./in-container/process-users.mjs", import.meta.url);
/** PID 1 and the server process, as the image's entrypoint starts them. */
const INIT_COMMAND = "/usr/bin/tini --";
const SERVER_COMMAND = "node /app/dist/index.js";
/** The bundled Orca CLI, its user's missing home directory, and its data path (Dockerfile). */
const ORCA_CLI_PATH = "/opt/orca/bin/orca-ide";
const SERVER_HOME = "/nonexistent";
const ORCA_DATA_PATH = "/data/orca";
/** Local commands that read the data directory and need no running Orca runtime. */
const READ_ONLY_COMMANDS = [["environment", "list"], ["status"]];

/** The fake credentials of one run. */
interface Tokens {
  /** The server's configured bearer token. */
  valid: string;
  /** A different token of the same shape. */
  wrong: string;
}

/** Orca's JSON envelope, as far as the checks read it. */
interface CliEnvelope {
  ok?: boolean;
  error?: { code?: string; message?: string };
}

/**
 * Runs every phase 2 check, stopping at the first failure.
 *
 * @param run - The smoke run whose image is tested.
 * @throws SmokeFailure from the first failing check.
 */
export async function runPhaseTwo(run: SmokeRun): Promise<void> {
  printSection("Phase 2: the HTTP transport");
  const tokens = { valid: fakeToken(), wrong: fakeToken() };
  registerSecretValues([tokens.valid, tokens.wrong]);
  await checkDefaultConfiguration(run, tokens);
  await checkAllowListWithoutLoopback(run, tokens.valid);
  await checkUnauthenticatedMode(run);
}

/** A random token that only this run knows. */
function fakeToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

/** The image's defaults plus a bearer token: no allow-list, bound to every interface. */
async function checkDefaultConfiguration(run: SmokeRun, tokens: Tokens): Promise<void> {
  const container = startServer(run, {
    variables: {},
    secrets: { MCP_HTTP_BEARER_TOKEN: tokens.valid },
  });
  await check("default configuration with a fake bearer token becomes healthy", () =>
    waitForHealthy(container),
  );
  await checkLockedEndpoint(publishedPort(container), tokens);
  await check("every process runs as the server user", () => checkProcessUsers(container));
  await check("the Orca CLI runs as a pure client with no home directory", () =>
    checkOrcaCliWithoutHome(container),
  );
  await check("/data and its subdirectories are 0700, files 0600", () => checkDataModes(container));
  await check("no token appears in the logs", () => checkTokensNotLogged(container, tokens));
  await check("docker stop ends it promptly with exit 0", () => checkStopsPromptly(container));
}

/** What a locked server answers, with its default allow-list. */
async function checkLockedEndpoint(port: number, tokens: Tokens): Promise<void> {
  const message = initializeRequest();
  await check("anonymous POST /mcp answers 401 with a challenge", () =>
    checkChallenge({ port, message }),
  );
  await check("a wrong token answers 401 with a challenge", () =>
    checkChallenge({ port, message, token: tokens.wrong }),
  );
  await check("authenticated MCP initialize succeeds", () =>
    checkInitialize({ port, message, token: tokens.valid }),
  );
  await check("GET /mcp answers 405", () =>
    checkStatus({ port, method: "GET" }, STATUS_METHOD_NOT_ALLOWED),
  );
  await check(`Host ${FOREIGN_HOST} answers 403 with the default allow-list`, () =>
    checkStatus({ port, message, token: tokens.valid, host: FOREIGN_HOST }, STATUS_FORBIDDEN),
  );
}

/**
 * An operator lists only a public name. The probe must send that name, because the server then
 * refuses every loopback Host with 403.
 */
async function checkAllowListWithoutLoopback(run: SmokeRun, token: string): Promise<void> {
  const container = startServer(run, {
    variables: { MCP_HTTP_ALLOWED_HOSTS: LISTED_HOST },
    secrets: { MCP_HTTP_BEARER_TOKEN: token },
  });
  await check(`MCP_HTTP_ALLOWED_HOSTS=${LISTED_HOST} alone becomes healthy`, () =>
    waitForHealthy(container),
  );
  const port = publishedPort(container);
  const message = initializeRequest();
  await check("Host 127.0.0.1 answers 403 with that list", () =>
    checkStatus({ port, message, token }, STATUS_FORBIDDEN),
  );
  await check(`Host ${LISTED_HOST} answers 401 anonymously and 200 with the token`, async () => {
    await checkChallenge({ port, message, host: LISTED_HOST });
    return checkInitialize({ port, message, token, host: LISTED_HOST });
  });
  await check("docker stop ends that one promptly with exit 0", () =>
    checkStopsPromptly(container),
  );
}

/** The explicit unauthenticated mode, with the default allow-list. */
async function checkUnauthenticatedMode(run: SmokeRun): Promise<void> {
  const container = startServer(run, {
    variables: { MCP_HTTP_ALLOW_UNAUTHENTICATED: "true" },
    secrets: {},
  });
  await check("explicit unauthenticated mode becomes healthy", () => waitForHealthy(container));
  const port = publishedPort(container);
  await check("anonymous MCP initialize succeeds in that mode", () =>
    checkInitialize({ port, message: initializeRequest() }),
  );
  await check("docker stop ends that one promptly with exit 0", () =>
    checkStopsPromptly(container),
  );
}

/** Sends a request and requires one status. */
async function expectStatus(mcpRequest: McpRequest, expected: number): Promise<HttpAnswer> {
  const answer = await sendMcp(mcpRequest);
  expectThat(answer.status === expected, `answered ${answer.status}, expected ${expected}`);
  return answer;
}

/** The request gets exactly the expected status. */
async function checkStatus(mcpRequest: McpRequest, expected: number): Promise<string> {
  await expectStatus(mcpRequest, expected);
  return String(expected);
}

/** Up and locked: no valid credential, no access, and a challenge that says what to send. */
async function checkChallenge(mcpRequest: McpRequest): Promise<string> {
  const answer = await expectStatus(mcpRequest, STATUS_UNAUTHORIZED);
  const challenge = answer.headers["www-authenticate"];
  expectThat(challenge !== undefined, "the 401 has no WWW-Authenticate header");
  return `401, WWW-Authenticate: ${challenge?.split(" ")[0]}`;
}

/** The request opens the endpoint, and the server names itself in its answer. */
async function checkInitialize(mcpRequest: McpRequest): Promise<string> {
  const answer = await expectStatus(mcpRequest, STATUS_OK);
  const response = readJsonRpc(answer) as { result?: { serverInfo?: { name?: string } } };
  const name = response.result?.serverInfo?.name;
  expectThat(name === SERVER_NAME, `the server calls itself "${name}", expected ${SERVER_NAME}`);
  return `200, serverInfo.name ${name}`;
}

/** tini, the server and anything they start run as the server user, with no UID kept as root. */
function checkProcessUsers(container: string): string {
  const output = dockerOutput(
    ["exec", "--interactive", container, "node", "--input-type=module", "-"],
    { input: readFileSync(PROCESS_USERS_URL, "utf8") },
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

/**
 * The bundled CLI, run as the server user whose home directory does not exist, answers local
 * commands and looks for its runtime under ORCA_USER_DATA_PATH (`getDefaultUserDataPath` in
 * Orca's `src/cli/runtime/profile/metadata.ts` reads that variable before any home directory).
 */
function checkOrcaCliWithoutHome(container: string): string {
  const home = dockerOutput(["exec", container, "printenv", "HOME"]);
  expectThat(home === SERVER_HOME, `HOME is ${home}, expected ${SERVER_HOME}`);
  const homeTest = runDocker(["exec", container, "test", "-e", SERVER_HOME]);
  expectThat(homeTest.status !== 0, `${SERVER_HOME} exists`);
  for (const command of READ_ONLY_COMMANDS) {
    const envelope = runOrcaCli(container, command);
    expectThat(envelope.ok === true, `${command.join(" ")} failed: ${envelope.error?.code}`);
  }
  const lookup = runOrcaCli(container, ["worktree", "list"]);
  const isUnderDataPath = lookup.error?.message?.includes(`${ORCA_DATA_PATH}/`) ?? false;
  expectThat(
    lookup.error?.code === "runtime_unavailable" && isUnderDataPath,
    `worktree list did not look for the runtime under ${ORCA_DATA_PATH}: ${lookup.error?.code}`,
  );
  const commandNames = READ_ONLY_COMMANDS.map((command) => command.join(" ")).join(", ");
  return `${commandNames} ok; runtime looked up under ${ORCA_DATA_PATH}`;
}

/** Runs one Orca CLI command in the container as the server user and reads its JSON envelope. */
function runOrcaCli(container: string, command: readonly string[]): CliEnvelope {
  const result = runDocker(["exec", container, ORCA_CLI_PATH, ...command, "--json"]);
  return JSON.parse(result.stdout) as CliEnvelope;
}

/**
 * The server created its data layout with owner-only permissions, and nothing under it is wider.
 *
 * @param container - The running server container.
 * @returns The directories checked.
 * @throws SmokeFailure when a directory or file has another mode or owner.
 */
export function checkDataModes(container: string): string {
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

/** The server never writes either token to its output, not even the one it refused. */
function checkTokensNotLogged(container: string, tokens: Tokens): string {
  const output = containerLogs(container);
  expectThat(!output.includes(tokens.valid), "the server's output contains the bearer token");
  expectThat(!output.includes(tokens.wrong), "the server's output contains the refused token");
  return `${output.split("\n").length} log lines scanned`;
}
