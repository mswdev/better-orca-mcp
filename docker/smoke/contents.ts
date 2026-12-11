/**
 * Phase 1 checks on what the image holds: no secret in its metadata, and nothing in it that
 * does not belong in a production image.
 */
import { isCredentialKey, redactText } from "../../src/redaction.js";
import { dockerOutput } from "./docker-cli.js";
import { type ImageDetails, oneOffOutput } from "./image.js";
import { expectThat } from "./report.js";
import type { SmokeRun } from "./resources.js";

/** The only entries allowed directly under /app. */
const APP_ENTRIES = ["LICENSE", "dist", "healthcheck.mjs", "node_modules", "package.json"];
/** `/app/<entry>` splits into three parts on `/`. */
const APP_ENTRY_DEPTH = 3;
/** Built output: bundled JavaScript only, no sources, maps or type declarations. */
const BUILT_FILE_PATTERN = /^\/app\/dist\/[\w.-]+\.js$/;
/** Content scans run as root, so that directories the server user cannot read are covered too. */
const ROOT_USER = "0:0";

/**
 * Names that must not exist anywhere in the image outside third-party packages: environment
 * files, git metadata, notes and documents (Markdown other than Node's own README and CHANGELOG
 * in /usr/local), this repository's sources, tests and tool configuration, and package manager
 * binaries and caches.
 */
const FORBIDDEN_NAME_TESTS = [
  ["-name", ".env"],
  ["-name", ".env.*"],
  ["-name", ".git"],
  ["-name", "docs"],
  ["-name", "*.md", "!", "-path", "/usr/local/*"],
  ["-name", "*.ts"],
  ["-name", "*.test.*"],
  ["-name", "*.map"],
  ["-name", "tsconfig*.json"],
  ["-name", "biome.json"],
  ["-name", "vitest*.config.*"],
  ["-name", ".npmrc"],
  ["-name", ".npm"],
  ["-name", ".yarn"],
  ["-name", "npm"],
  ["-name", "npx"],
  ["-name", "yarn"],
  ["-name", "corepack"],
  ["-path", "/var/lib/apt/lists/*"],
];
/** Kernel file systems, and third-party trees shipped as published, with their own tests and sources. */
const PRUNED_PATHS = [
  ["-path", "/proc"],
  ["-path", "/sys"],
  ["-path", "/app/node_modules"],
  ["-path", "/opt/orca"],
];
/** Third-party trees, scanned only for environment files. */
const THIRD_PARTY_PATHS = ["/app/node_modules", "/opt/orca"];

/**
 * Fails when the image's environment, labels or build history hold anything the strict
 * redactor would remove, or when any environment variable has a credential name. Only the
 * variable name or label key is reported, never the value.
 *
 * @param run - The smoke run whose image is checked.
 * @param details - The inspected image.
 * @returns How many entries were scanned.
 */
export function checkNoSecretsInMetadata(run: SmokeRun, details: ImageDetails): string {
  const variables = details.Config.Env ?? [];
  const labels = Object.entries(details.Config.Labels ?? {}).map(
    ([key, value]) => `${key}=${value}`,
  );
  const history = dockerOutput([
    "history",
    "--no-trunc",
    "--format",
    "{{.CreatedBy}}",
    run.imageTag,
  ])
    .split("\n")
    .filter((line) => line.length > 0);
  for (const entry of [...variables, ...labels]) {
    const name = entry.slice(0, entry.indexOf("="));
    expectThat(!isCredentialKey(name), `${name} has a credential name`);
    expectThat(redactText(entry) === entry, `${name} holds a secret-looking value`);
  }
  for (const [index, line] of history.entries()) {
    expectThat(redactText(line) === line, `history step ${index} holds a secret-looking value`);
  }
  return `${variables.length} variables, ${labels.length} labels, ${history.length} history steps`;
}

/**
 * Fails unless /app holds exactly the package manifest, the licence, the health probe, the
 * bundled server and its production dependencies.
 *
 * @param run - The smoke run whose image is checked.
 * @returns How many files were listed.
 */
export function checkAppDirectory(run: SmokeRun): string {
  const listing = oneOffOutput(run, {
    entrypoint: "find",
    command: ["/app", "-mindepth", "1", "-path", "/app/node_modules/*", "-prune", "-o", "-print"],
  }).split("\n");
  const topLevel = listing.filter((path) => path.split("/").length === APP_ENTRY_DEPTH);
  const entries = topLevel.map((path) => path.slice("/app/".length)).sort();
  expectThat(
    JSON.stringify(entries) === JSON.stringify(APP_ENTRIES),
    `/app holds ${entries.join(", ")}; expected ${APP_ENTRIES.join(", ")}`,
  );
  const built = listing.filter((path) => path.startsWith("/app/dist/"));
  const strays = built.filter((path) => !BUILT_FILE_PATTERN.test(path));
  expectThat(built.length > 0, "/app/dist is empty");
  expectThat(
    strays.length === 0,
    `/app/dist holds more than bundled JavaScript: ${strays.join(", ")}`,
  );
  return `${listing.length} entries outside node_modules`;
}

/**
 * Joins `find` tests with `-o`.
 *
 * @param tests - Each test's arguments, such as `["-name", ".env"]`.
 * @returns The tests joined by `-o`.
 */
function anyOf(tests: readonly string[][]): string[] {
  return tests.flatMap((test, index) => (index === 0 ? test : ["-o", ...test]));
}

/**
 * Fails when any forbidden name exists in the image outside third-party trees, or when a
 * third-party tree holds an environment file. Runs as root, so nothing is hidden by permissions.
 *
 * @param run - The smoke run whose image is checked.
 * @returns A short summary.
 */
export function checkNoForbiddenFiles(run: SmokeRun): string {
  const found = oneOffOutput(run, {
    user: ROOT_USER,
    entrypoint: "find",
    command: ["/", "-xdev", "(", ...anyOf(PRUNED_PATHS), ")", "-prune", "-o"].concat([
      "(",
      ...anyOf(FORBIDDEN_NAME_TESTS),
      ")",
      "-print",
    ]),
  });
  expectThat(found === "", `the image holds files it should not:\n${found}`);
  const environmentFiles = oneOffOutput(run, {
    user: ROOT_USER,
    entrypoint: "find",
    command: [...THIRD_PARTY_PATHS, "(", "-name", ".env", "-o", "-name", ".env.*", ")", "-print"],
  });
  expectThat(
    environmentFiles === "",
    `third-party files include environment files:\n${environmentFiles}`,
  );
  return `${FORBIDDEN_NAME_TESTS.length} forbidden patterns, run as root`;
}
