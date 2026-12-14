/**
 * Phase 1: checks that need no working MCP transport.
 */
import { readFileSync } from "node:fs";
import type { BuildInputs } from "../build-inputs.js";
import { checkAppDirectory, checkNoForbiddenFiles, checkNoSecretsInMetadata } from "./contents.js";
import {
  type ImageDetails,
  imageVariable,
  inspectImage,
  oneOffOutput,
  runOneOff,
} from "./image.js";
import { check, expectThat, printSection } from "./report.js";
import type { SmokeRun } from "./resources.js";
import { checkRuntimeMethodsLoad } from "./rpc/rpc-check.js";
import { checkSandboxRunsScript } from "./sandbox/sandbox-check.js";

/** The fixed numeric user and group the server runs as; operators chown bind mounts to it. */
export const SERVER_UID = "10001";
/** The fixed numeric group of the server user. */
export const SERVER_GID = "10001";
/** The only places the server user may write: its data volume and the temporary directory. */
const WRITABLE_PATHS = ["/data", "/tmp"];
/** Orca's notice, as shipped in its server tarball. */
const ORCA_LICENCE_PATH = "/opt/orca/LICENSE";
/** This project's own notice. */
const APP_LICENCE_PATH = "/app/LICENSE";
const MIT_HEADING = "MIT License";
const MIT_GRANT = "Permission is hereby granted, free of charge";
/** Size and content scans run as root, so nothing is hidden by permissions. */
const ROOT_USER = "0:0";
/** The configuration error must arrive well before this. */
const REFUSAL_TIMEOUT_MS = 30_000;
/** The variable the refusal must name. */
const BEARER_TOKEN_VARIABLE = "MCP_HTTP_BEARER_TOKEN";
/** Operator commands run from here, away from /app, so the bundle must carry the Orca pin. */
const OPERATOR_WORKDIR = "/tmp";
/** Exercises the health probe against a fake endpoint inside the image. */
const HEALTHCHECK_CASES_URL = new URL("./in-container/healthcheck-cases.mjs", import.meta.url);
const EXPECTED_HEALTHCHECK = ["CMD", "node", "/app/healthcheck.mjs"];
const BYTES_PER_MEGABYTE = 1_000_000;
/** `du` counts in units of this many bytes with `--block-size=1M`. */
const DU_MEGABYTE = "1MB";

/** What phase 1 works on. */
export interface PhaseOneContext {
  run: SmokeRun;
  inputs: BuildInputs;
}

/**
 * Runs every phase 1 check, stopping at the first failure.
 *
 * @param context - The smoke run and the inputs the image was built from.
 * @throws SmokeFailure from the first failing check.
 */
export async function runPhaseOne(context: PhaseOneContext): Promise<void> {
  const { run, inputs } = context;
  const details = inspectImage(run);
  printSection("Phase 1: the image");
  await check("runs as a fixed non-root user", () => checkUser(run, details));
  await check("can write only to /data and /tmp", () => checkWritablePaths(run));
  await check("--version prints the package version", () => checkVersion(run, inputs));
  await check("bundled Orca CLI reports the pinned version", () =>
    checkOrcaCli(run, details, inputs),
  );
  await check("Orca's MIT notice and the project's are present", () => checkLicences(run));
  await check("HTTP without authentication refuses to start", () => checkRefusesOpenHttp(run));
  await check("pair list answers an empty list without a token", () => checkPairList(run));
  await check("doctor --json reports no targets without a token", () => checkDoctor(run));
  await check("health probe decides correctly", () => checkHealthProbe(run, details));
  await check("the sandbox runs a script in the image", () => checkSandboxRunsScript(run));
  await check("runtime methods load from the bundle and reach the native backend", () =>
    checkRuntimeMethodsLoad(run),
  );
  await check("no secret in environment, labels or history", () =>
    checkNoSecretsInMetadata(run, details),
  );
  await check("/app holds only what production needs", () => checkAppDirectory(run));
  await check("no stray files, sources, tests or package managers", () =>
    checkNoForbiddenFiles(run),
  );
  await check("image size", () => imageSize(run, details));
}

/** The image's configured user is the fixed UID and GID, and so is a process started from it. */
function checkUser(run: SmokeRun, details: ImageDetails): string {
  const expected = `${SERVER_UID}:${SERVER_GID}`;
  expectThat(details.Config.User === expected, `USER is "${details.Config.User}", not ${expected}`);
  const uid = oneOffOutput(run, { entrypoint: "id", command: ["-u"] });
  const gid = oneOffOutput(run, { entrypoint: "id", command: ["-g"] });
  expectThat(`${uid}:${gid}` === expected, `a process runs as ${uid}:${gid}, not ${expected}`);
  return `UID ${uid}, GID ${gid}`;
}

/**
 * `find -writable` asks the kernel, as the server user, about every path on the image's file
 * system. `-xdev` stops at mount points, so /data (a volume) is listed itself but not entered.
 */
function checkWritablePaths(run: SmokeRun): string {
  const result = runOneOff(run, {
    entrypoint: "find",
    command: ["/", "-xdev", "(", "-path", "/proc", "-o", "-path", "/sys", ")"].concat([
      "-prune",
      "-o",
      "-writable",
      "-print",
    ]),
  });
  const writable = result.stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .sort();
  expectThat(
    JSON.stringify(writable) === JSON.stringify(WRITABLE_PATHS),
    `writable paths are ${writable.join(", ")}; expected ${WRITABLE_PATHS.join(", ")}`,
  );
  oneOffOutput(run, { entrypoint: "touch", command: ["/data/.smoke-write"] });
  return writable.join(", ");
}

/** The entrypoint passes `--version` through to the server. */
function checkVersion(run: SmokeRun, inputs: BuildInputs): string {
  const printed = oneOffOutput(run, { command: ["--version"] });
  expectThat(
    printed === inputs.packageVersion,
    `printed "${printed}", expected ${inputs.packageVersion}`,
  );
  return printed;
}

/** ORCA_CLI_PATH names the bundled CLI, and both it and `orca-ide` on PATH report the pin. */
function checkOrcaCli(run: SmokeRun, details: ImageDetails, inputs: BuildInputs): string {
  const cliPath = imageVariable(details, "ORCA_CLI_PATH");
  expectThat(cliPath !== undefined, "ORCA_CLI_PATH is not set");
  for (const entrypoint of [String(cliPath), "orca-ide"]) {
    const printed = oneOffOutput(run, { entrypoint, command: ["--version"] });
    expectThat(
      printed === inputs.pin.version,
      `${entrypoint} printed "${printed}", expected ${inputs.pin.version}`,
    );
  }
  return `${cliPath} ${inputs.pin.version}`;
}

/** Orca's MIT notice ships with its CLI; the project's own notice sits beside the server. */
function checkLicences(run: SmokeRun): string {
  for (const path of [ORCA_LICENCE_PATH, APP_LICENCE_PATH]) {
    const text = oneOffOutput(run, { entrypoint: "cat", command: [path] });
    expectThat(text.startsWith(MIT_HEADING), `${path} does not start with "${MIT_HEADING}"`);
    expectThat(text.includes(MIT_GRANT), `${path} lacks the MIT permission notice`);
  }
  return `${ORCA_LICENCE_PATH}, ${APP_LICENCE_PATH}`;
}

/** The image defaults to HTTP; without a token, OAuth or the explicit opt-out it must not start. */
function checkRefusesOpenHttp(run: SmokeRun): string {
  const result = runOneOff(run, { timeoutMs: REFUSAL_TIMEOUT_MS });
  expectThat(result.status !== null, `the server was still running after ${REFUSAL_TIMEOUT_MS} ms`);
  expectThat(result.status !== 0, "the server exited 0 without authentication");
  expectThat(
    result.stderr.includes(BEARER_TOKEN_VARIABLE),
    `the error does not name ${BEARER_TOKEN_VARIABLE}: ${result.stderr.trim()}`,
  );
  return `exit ${result.status}`;
}

/**
 * `pair list` needs no transport settings: it runs with the image's defaults, HTTP and no token,
 * which a server start refuses. A fresh /data holds no pairings.
 */
function checkPairList(run: SmokeRun): string {
  const printed = oneOffOutput(run, {
    workdir: OPERATOR_WORKDIR,
    command: ["pair", "list", "--json"],
  });
  const listing = JSON.parse(printed) as { targets?: unknown[]; skipped?: unknown[] };
  expectThat(
    listing.targets?.length === 0 && listing.skipped?.length === 0,
    `pair list printed ${printed}`,
  );
  return "no targets, none skipped";
}

/** `doctor` with no targets reports none and exits 0, with the image's defaults as above. */
function checkDoctor(run: SmokeRun): string {
  const result = runOneOff(run, { workdir: OPERATOR_WORKDIR, command: ["doctor", "--json"] });
  expectThat(result.status === 0, `doctor exited ${result.status}: ${result.stderr.trim()}`);
  const report = JSON.parse(result.stdout) as { targets?: unknown[] };
  expectThat(report.targets?.length === 0, `doctor printed ${result.stdout.trim()}`);
  return "exit 0, no targets";
}

/** The image declares the probe, and the probe's decisions hold against a fake endpoint. */
function checkHealthProbe(run: SmokeRun, details: ImageDetails): string {
  const test = details.Config.Healthcheck?.Test ?? [];
  expectThat(
    JSON.stringify(test) === JSON.stringify(EXPECTED_HEALTHCHECK),
    `HEALTHCHECK is ${test.join(" ")}`,
  );
  const result = runOneOff(run, {
    entrypoint: "node",
    command: ["--input-type=module", "-"],
    input: readFileSync(HEALTHCHECK_CASES_URL, "utf8"),
  });
  const lines = result.stdout.trim().split("\n");
  expectThat(
    result.status === 0,
    `probe cases failed:\n${lines.filter((line) => !line.startsWith("ok")).join("\n")}`,
  );
  return `${lines.length} cases`;
}

/**
 * Reports the size two ways: what the files take unpacked (`du` over the image's own file system,
 * as root), and what the image store reports, which is the compressed size with the containerd
 * store and the unpacked size with the classic one.
 */
function imageSize(run: SmokeRun, details: ImageDetails): string {
  const usage = oneOffOutput(run, {
    user: ROOT_USER,
    entrypoint: "du",
    command: ["--summarize", "--one-file-system", `--block-size=${DU_MEGABYTE}`, "/"],
  });
  const unpacked = usage.split(/\s+/)[0];
  return `${unpacked} MB unpacked, image store reports ${Math.round(details.Size / BYTES_PER_MEGABYTE)} MB`;
}
