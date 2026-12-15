/**
 * The image suite's host side, run by `sh integration/run.sh image` once the harness is up and the
 * product image is built. It:
 *
 * 1. makes a bearer token per product container, in memory, and writes each through the runner's
 *    standard input to the image-secrets volume;
 * 2. pairs each product container with the harness server through the product's own
 *    `pair add`, piping the one-time link from the server's `pair --json` output to its standard
 *    input: the link is never in an argument, a file or a log;
 * 3. starts the product containers and waits until Docker reports them healthy;
 * 4. runs the runner-side tests (`product.image.test.ts`) and keeps their output;
 * 5. checks from the host: health, /data modes and owner, the audit logs, and that no secret
 *    appears in the containers' logs, the audit logs, `docker inspect`, `docker ps`, any result
 *    the tests received, or the tests' output.
 *
 * Secrets live only in this process's memory. Everything it prints passes the shared redactor
 * with the secrets registered, and the scan prints counts only.
 */
import { randomBytes } from "node:crypto";
import { dockerOutput } from "../../docker/smoke/docker-cli.js";
import {
  check,
  expectThat,
  printLine,
  printSection,
  SmokeFailure,
} from "../../docker/smoke/report.js";
import { HARNESS_ENVIRONMENT_NAME } from "../../src/test-support/orca-cli.js";
import { parsePairingOffer } from "../../src/test-support/pairing-offer.js";
import { composeSettingsFromEnvironment, HarnessCompose } from "./harness-compose.js";
import {
  type AuditExpectation,
  checkAuditLog,
  checkDataFiles,
  checkHealthy,
  PRODUCT_SERVICES,
  type ProductService,
  readSettledAuditLog,
} from "./host-checks.js";
import { RESULTS_PATH } from "./product-client.js";
import { type ScanSource, SecretSet, scannerFindsPlantedSecret } from "./secret-scan.js";

/** Random bytes per bearer token; hex-encoded it is 64 characters. */
const TOKEN_BYTES = 32;
/** Starting and health-checking the products. */
const START_TIMEOUT_MS = 5 * 60 * 1000;
/** The runner-side tests start stub agents and drive them through the products. */
const TEST_TIMEOUT_MS = 20 * 60 * 1000;
const PAIRED_OUTPUT = `Paired ${HARNESS_ENVIRONMENT_NAME}.`;
/** The tools the full-tier product's tests call, and the doctor resource's audit name. */
const FULL_TIER_CALLERS = [
  "orca_targets",
  "orca_worktree_list",
  "orca_fleet_status",
  "orca_agent_list",
  "orca_agent_read",
  "orca_session_search",
  "orca_agent_send",
  "orca_agent_wait",
  "orca_agent_respond",
  "orca_work_start",
  "orca_run_read",
  "orca_run_write",
  "orca_execute",
  "orca-doctor",
];
/**
 * What each product's audit must hold. A tool refused for the tier never has the operation it
 * would have run allowed or run; the gate records the refusal as a denial. So the observe product
 * never sends or changes a worktree, and the message product never types into a terminal, creates
 * a worktree or launches an agent. (`orca_search` and `orca_describe` reach no Orca, so they write
 * no audit records.)
 */
const EXPECTED_AUDITS: Readonly<Record<ProductService, AuditExpectation>> = {
  product: { callers: FULL_TIER_CALLERS, forbiddenOperations: [], ranOnce: ["rpc:status.get"] },
  "product-observe": {
    callers: ["orca_targets", "orca_run_write", "orca-doctor"],
    forbiddenOperations: ["cli:agent send", "cli:orchestration send", "cli:worktree set"],
  },
  "product-message": {
    callers: ["orca_agent_send"],
    forbiddenOperations: ["cli:terminal send", "cli:worktree create", "cli:agent launch"],
  },
};
const EXIT_FAILURE = 1;

/** Runs the suite; any failed check ends it with a non-zero exit. */
async function main(): Promise<void> {
  const compose = new HarnessCompose(composeSettingsFromEnvironment());
  const secrets = new SecretSet();
  printSection("Image suite: tokens, pairing and start");
  for (const service of PRODUCT_SERVICES) {
    await check(`${service}: bearer token written to the image-secrets volume`, () =>
      writeToken(compose, service, secrets),
    );
    await check(`${service}: paired with the harness by its own pair add`, () =>
      pairProduct(compose, service, secrets),
    );
  }
  await check("every product started and healthy", () => startProducts(compose));
  printSection("Image suite: runner tests against the products over HTTP");
  const testOutput = runRunnerTests(compose);
  printSection("Image suite: host checks");
  const audits = await checkProducts(compose);
  await checkNoSecretAnywhere(compose, secrets, [
    ...audits,
    { name: "the tests' output", text: testOutput },
  ]);
}

/** Makes a token, keeps it as a secret, and writes it where the product reads it. */
function writeToken(compose: HarnessCompose, service: ProductService, secrets: SecretSet): string {
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  secrets.add(token);
  // The file name is the service name, passed as an argument; the token arrives on stdin.
  const script = 'umask 022 && cat > "/run/image-secrets/$1.token"';
  compose.output(["exec", "-T", "runner", "sh", "-c", script, "sh", service], { input: token });
  return `${token.length} characters, by standard input`;
}

/** Pairs one product with a fresh one-time link, piped from the server to `pair add`. */
function pairProduct(compose: HarnessCompose, service: ProductService, secrets: SecretSet): string {
  const printed = compose.output([
    "exec",
    "-T",
    "orca-server",
    "orca-ide",
    "pair",
    "--address",
    "orca-server",
    "--json",
  ]);
  const offer = parsePairingOffer(printed);
  secrets.add(...offer.secrets);
  const pairing = compose.run(
    ["run", "--rm", "-T", "--no-deps", service, "pair", "add", "--name", HARNESS_ENVIRONMENT_NAME],
    { input: `${offer.pairingUrl}\n` },
  );
  expectThat(pairing.status === 0, `${service}: pair add exited with ${pairing.status}`);
  expectThat(
    pairing.stdout.trim() === PAIRED_OUTPUT,
    `${service}: pair add did not print "${PAIRED_OUTPUT}"`,
  );
  return `"${PAIRED_OUTPUT}", the link by standard input`;
}

/** Starts every product and waits until Docker reports them healthy. */
function startProducts(compose: HarnessCompose): string {
  compose.output(["up", "--detach", "--wait", "--no-deps", ...PRODUCT_SERVICES], {
    timeoutMs: START_TIMEOUT_MS,
  });
  return "docker compose up --wait";
}

/**
 * Runs the runner-side tests and prints their output, redacted. A failure is reported after the
 * output, so it can be read.
 */
function runRunnerTests(compose: HarnessCompose): string {
  const run = compose.run(
    [
      "exec",
      "-T",
      "runner",
      "npx",
      "--no-install",
      "vitest",
      "run",
      "--config",
      "integration/image-suite/vitest.config.ts",
    ],
    { timeoutMs: TEST_TIMEOUT_MS },
  );
  const output = `${run.stdout}${run.stderr}`;
  for (const line of output.trimEnd().split("\n")) {
    printLine(`    ${line}`);
  }
  if (run.status !== 0) {
    throw new SmokeFailure(`the runner-side tests exited with ${run.status}`);
  }
  return output;
}

/** Health, /data and audit checks per product; returns each product's audit log to scan. */
async function checkProducts(compose: HarnessCompose): Promise<ScanSource[]> {
  const audits: ScanSource[] = [];
  for (const service of PRODUCT_SERVICES) {
    await check(`${service}: health probe`, () => checkHealthy(compose, service));
    await check(`${service}: /data owned by the server user, 0700 and 0600`, () =>
      checkDataFiles(compose, service),
    );
    const text = await readSettledAuditLog(compose, service);
    await check(`${service}: audit log`, () => checkAuditLog(text, EXPECTED_AUDITS[service]));
    audits.push({ name: `${service} audit log`, text });
  }
  return audits;
}

/** Scans every place a secret could leak to and fails on any occurrence; prints counts only. */
async function checkNoSecretAnywhere(
  compose: HarnessCompose,
  secrets: SecretSet,
  captured: readonly ScanSource[],
): Promise<void> {
  await check("the secret scan finds a planted value", () => {
    expectThat(scannerFindsPlantedSecret(), "the scanner missed the planted value");
    expectThat(
      secrets.size >= PRODUCT_SERVICES.length * 2,
      "fewer secrets than a token and a link per product",
    );
    return `${secrets.size} secret forms held`;
  });
  const sources = [...captured, ...containerSources(compose)];
  for (const finding of secrets.scan(sources)) {
    await check(`no secret in ${finding.name}`, () => {
      expectThat(finding.bytes > 0, `${finding.name} is empty, so scanning it proves nothing`);
      expectThat(
        finding.occurrences === 0,
        `${finding.occurrences} secret occurrence(s) in ${finding.name}`,
      );
      return `0 of ${secrets.size} in ${finding.bytes} bytes`;
    });
  }
}

/** The products' logs and inspected configuration, the project's process table, and the results. */
function containerSources(compose: HarnessCompose): ScanSource[] {
  const containers = PRODUCT_SERVICES.map((service) => compose.output(["ps", "--quiet", service]));
  return [
    {
      name: "the product containers' logs",
      text: compose.output(["logs", "--no-color", ...PRODUCT_SERVICES]),
    },
    { name: "docker inspect of the products", text: dockerOutput(["inspect", ...containers]) },
    { name: "docker ps command lines", text: projectProcessTable(compose) },
    {
      name: "every tool result and resource body",
      text: compose.output(["exec", "-T", "runner", "cat", RESULTS_PATH]),
    },
  ];
}

/** `docker ps` of this harness project's containers alone, with whole command lines. */
function projectProcessTable(compose: HarnessCompose): string {
  const project = `label=com.docker.compose.project=${compose.settings.project}`;
  return dockerOutput([
    "ps",
    "--all",
    "--no-trunc",
    "--filter",
    project,
    "--format",
    "{{.Names}} {{.Command}}",
  ]);
}

main().catch((error: unknown) => {
  printLine(`Image suite failed: ${error instanceof Error ? error.message : "unknown error"}`);
  process.exitCode = EXIT_FAILURE;
});
