/**
 * Phase 3: OAuth. One server container runs with OAuth on and fake values. Each client step runs
 * in a throwaway container from the same image that shares the server's network namespace, so the
 * public URL, `http://127.0.0.1:3000`, is the same address for the server and its client, and no
 * port has to be known before the server starts. Nothing leaves the containers but the checks.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { MAX_FAILED_LOGINS_PER_SOURCE } from "../../../src/auth/oauth/web/operator-login.js";
import { redactText, registerSecretValues } from "../../../src/redaction.js";
import { dockerOutput } from "../docker-cli.js";
import { checkDataModes } from "../phase-2.js";
import { check, expectThat, printSection } from "../report.js";
import type { SmokeRun } from "../resources.js";
import {
  checkStopsPromptly,
  containerLogs,
  startServer,
  waitForHealthy,
} from "../server-container.js";

const CLIENT_SCRIPT_URL = new URL("./in-container/oauth-client.mjs", import.meta.url);
/** The server's tier: the consent page offers the tiers up to it. */
const SERVER_TIER = "message";
/** The tier the operator chooses, below the server's. */
const CHOSEN_TIER = "observe";
/** Random bytes in the fake operator password. */
const PASSWORD_BYTES = 24;
const SERVER_ENTRY = ["node", "/app/dist/index.js"];
const OAUTH_DIRECTORY = "/data/oauth";
const OAUTH_FILES = [`${OAUTH_DIRECTORY}/oauth.sqlite`, `${OAUTH_DIRECTORY}/keys.json`];
const PRIVATE_FILE_MODE = "600";
/**
 * The addresses the client steps come from. The server trusts its own loopback address as a
 * proxy, and each step sends its address as `X-Forwarded-For`, as a proxy in front would.
 */
const STRANGER_SOURCE = "203.0.113.7";
const OPERATOR_SOURCE = "198.51.100.20";
/** The OAuth server, at debug so the log scan sees every line the server can write. */
const OAUTH_VARIABLES = {
  MCP_OAUTH_ENABLED: "true",
  MCP_HTTP_TRUSTED_PROXIES: "127.0.0.1",
  MCP_PUBLIC_URL: "http://127.0.0.1:3000",
  MCP_OAUTH_DYNAMIC_REGISTRATION: "true",
  ORCA_MCP_TIER: SERVER_TIER,
  LOG_LEVEL: "debug",
};

/** One check the client made. */
interface ClientCheck {
  name: string;
  ok: boolean;
  detail: string;
}

/** A signed-in client's credentials; secrets, never printed. */
interface ClientState {
  clientId: string;
  accessToken: string;
  refreshToken: string;
}

/** What one client step printed. */
interface ClientOutcome {
  checks: ClientCheck[];
  state?: ClientState;
  secrets?: string[];
}

/** The server container and what its clients need. */
interface OAuthServer {
  run: SmokeRun;
  container: string;
  password: string;
  /** Every secret the clients saw, for the log scan. */
  secrets: string[];
}

/** One grant as `grants list --json` prints it. */
interface ListedGrant {
  grantId: string;
  clientId: string;
  tier?: string;
  liveTokenCount: number;
}

/**
 * Runs every phase 3 check, stopping at the first failure.
 *
 * @param run - The smoke run whose image is tested.
 * @throws SmokeFailure from the first failing check.
 */
export async function runPhaseThree(run: SmokeRun): Promise<void> {
  printSection("Phase 3: OAuth, with a full sign-in from a client container");
  const server = await startOAuthServer(run);
  await reportClient(runClient(server, { mode: "anonymous" }));
  // The stranger's address signs in once unlocked: its third sign-in of the minute, the most
  // one address may start, so the lock step must open no more than two.
  const states = [await checkLockAndUnlock(server), await signIn(server, STRANGER_SOURCE)];
  await checkRevocations(server, states);
  await check("the OAuth store and keys are 0600 under /data/oauth", () => checkOAuthFiles(server));
  await check("/data and its subdirectories are 0700, files 0600", () =>
    checkDataModes(server.container),
  );
  await check("the server logged the requests as OAuth-authenticated", () =>
    checkOAuthLogged(server),
  );
  await check("no password, code, token or cookie appears in the logs", () =>
    checkSecretsNotLogged(server),
  );
  await check("docker stop ends it promptly with exit 0", () =>
    checkStopsPromptly(server.container),
  );
}

/** Starts the server with OAuth on and a fresh fake password, and waits until it is healthy. */
async function startOAuthServer(run: SmokeRun): Promise<OAuthServer> {
  const password = randomBytes(PASSWORD_BYTES).toString("hex");
  registerSecretValues([password]);
  const container = startServer(run, {
    variables: OAUTH_VARIABLES,
    secrets: { MCP_OAUTH_OPERATOR_PASSWORD: password },
  });
  await check("OAuth on, with fake values, becomes healthy", () => waitForHealthy(container));
  return { run, container, password, secrets: [password] };
}

/**
 * Runs one client step in a throwaway container in the server's network namespace. The password
 * and the state reach it by name from the Docker CLI's environment, never on a command line.
 */
function runClient(
  server: OAuthServer,
  step: { mode: string; state?: unknown; source?: string },
): ClientOutcome {
  const args = [
    ...["run", "--rm", "--interactive", ...server.run.labelArguments()],
    ...["--network", `container:${server.container}`, "--entrypoint", "node"],
    ...["--env", `SMOKE_OAUTH_MODE=${step.mode}`, "--env", `SMOKE_OAUTH_TIER=${CHOSEN_TIER}`],
    ...["--env", `SMOKE_OAUTH_ATTEMPTS=${MAX_FAILED_LOGINS_PER_SOURCE}`],
    ...["--env", `SMOKE_OAUTH_SOURCE=${step.source ?? ""}`],
    ...["--env", "MCP_OAUTH_OPERATOR_PASSWORD", "--env", "SMOKE_OAUTH_STATE"],
    ...[server.run.imageTag, "--input-type=module", "-"],
  ];
  const environment = {
    MCP_OAUTH_OPERATOR_PASSWORD: server.password,
    SMOKE_OAUTH_STATE: JSON.stringify(step.state ?? null),
  };
  const input = readFileSync(CLIENT_SCRIPT_URL, "utf8");
  const output = dockerOutput(args, { input, environment });
  const outcome = JSON.parse(output.split("\n").at(-1) ?? "{}") as ClientOutcome;
  registerSecretValues(outcome.secrets ?? []);
  server.secrets.push(...(outcome.secrets ?? []));
  return outcome;
}

/** Reports each of the client's checks as a check of this run. */
async function reportClient(outcome: ClientOutcome): Promise<void> {
  for (const clientCheck of outcome.checks) {
    await check(clientCheck.name, () => {
      expectThat(clientCheck.ok, redactText(clientCheck.detail));
      return redactText(clientCheck.detail);
    });
  }
}

/**
 * A stranger's wrong passwords lock sign-in from their address only: the operator signs in from
 * another address while the lock holds, and the operator command then clears it while the
 * server runs. Returns the operator's signed-in state.
 */
async function checkLockAndUnlock(server: OAuthServer): Promise<ClientState> {
  await reportClient(runClient(server, { mode: "lock", source: STRANGER_SOURCE }));
  const state = await signIn(server, OPERATOR_SOURCE);
  await check("oauth unlock, run in the running container, reports and clears the lock", () => {
    const output = runOperator(server, ["oauth", "unlock"]);
    expectThat(output.startsWith("Sign-in from 1 address was locked until "), output);
    return output;
  });
  return state;
}

/** One full sign-in through the client container, from an address, returning its state. */
async function signIn(server: OAuthServer, source: string): Promise<ClientState> {
  const outcome = runClient(server, { mode: "sign-in", source });
  await reportClient(outcome);
  expectThat(outcome.state !== undefined, "the sign-in returned no state");
  return outcome.state as ClientState;
}

/**
 * The client revokes its access token, the operator the other client's grant, and both grants'
 * tokens stop working. The library removes every token of the grant when a client revokes one,
 * but keeps the grant record (`revokeGrantPolicy` in `lib/helpers/defaults.js`), so that grant
 * stays listed with no live token.
 */
async function checkRevocations(server: OAuthServer, states: ClientState[]): Promise<void> {
  const [first, second] = states;
  await check(`grants list shows ${states.length} live grants at the ${CHOSEN_TIER} tier`, () =>
    checkLiveGrants(listGrants(server), states.length),
  );
  await reportClient(runClient(server, { mode: "revoke", state: first }));
  await check("grants revoke <id> revokes the second client's grant", () => {
    const grant = listGrants(server).find((listed) => listed.clientId === second?.clientId);
    expectThat(grant !== undefined, "the second client's grant is not listed");
    return runOperator(server, ["grants", "revoke", grant?.grantId ?? ""]);
  });
  await reportClient(runClient(server, { mode: "check-revoked", state: states }));
  await check("grants list shows no live token, and not the operator-revoked grant", () =>
    checkNoLiveGrant(listGrants(server), second?.clientId),
  );
}

/** Runs an operator command in the server container, as the server user, with its environment. */
function runOperator(server: OAuthServer, command: readonly string[]): string {
  return dockerOutput(["exec", server.container, ...SERVER_ENTRY, ...command]);
}

/** The grants, as the operator command lists them. */
function listGrants(server: OAuthServer): ListedGrant[] {
  return (
    JSON.parse(runOperator(server, ["grants", "list", "--json"])) as { grants: ListedGrant[] }
  ).grants;
}

/** Checks the count, tier and live tokens of the listed grants. */
function checkLiveGrants(grants: ListedGrant[], expected: number): string {
  expectThat(grants.length === expected, `${grants.length} grants listed, expected ${expected}`);
  const isEachLive = grants.every(
    (grant) => grant.tier === CHOSEN_TIER && grant.liveTokenCount > 0,
  );
  expectThat(isEachLive, "a grant has another tier or no live token");
  return `${grants.length} grant(s)`;
}

/** No listed grant has a live token, and the revoked client's grant is gone. */
function checkNoLiveGrant(grants: ListedGrant[], revokedClientId: string | undefined): string {
  expectThat(
    grants.every((grant) => grant.liveTokenCount === 0),
    "a listed grant still has a live token",
  );
  expectThat(
    grants.every((grant) => grant.clientId !== revokedClientId),
    "the operator-revoked grant is still listed",
  );
  return `${grants.length} grant(s) listed, none live`;
}

/** The database (with its log files) and the key file are 0600. */
function checkOAuthFiles(server: OAuthServer): string {
  const listing = dockerOutput(["exec", server.container, "find", OAUTH_DIRECTORY, "-type", "f"]);
  const files = [...new Set([...OAUTH_FILES, ...listing.split("\n")])];
  const modes = dockerOutput(["exec", server.container, "stat", "--format", "%a %n", ...files]);
  const loose = modes.split("\n").filter((line) => !line.startsWith(`${PRIVATE_FILE_MODE} `));
  expectThat(loose.length === 0, `files with other modes: ${loose.join("; ")}`);
  return files.join(", ");
}

/** The transport saw the client's requests as OAuth ones, at debug level. */
function checkOAuthLogged(server: OAuthServer): string {
  const lines = containerLogs(server.container).split("\n");
  const oauthLines = lines.filter((line) => line.includes('"scheme":"oauth"'));
  expectThat(oauthLines.length > 0, "no request was logged with the oauth scheme");
  return `${oauthLines.length} line(s)`;
}

/** Nothing the clients saw, nor the password, is in the server's output. */
function checkSecretsNotLogged(server: OAuthServer): string {
  const output = containerLogs(server.container);
  const found = server.secrets.filter((secret) => output.includes(secret));
  expectThat(found.length === 0, `${found.length} secret value(s) appear in the logs`);
  return `${server.secrets.length} values, ${output.split("\n").length} log lines scanned`;
}
