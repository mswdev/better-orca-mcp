/**
 * Moves the Orca pin to Orca's latest release and regenerates what is derived from it, for a
 * person or for the nightly drift workflow (`.github/workflows/orca-drift.yml`).
 *
 *   npm run orca-drift                           bump to Orca's latest release
 *   npm run orca-drift -- --release v1.4.312     bump to this release
 *   npm run orca-drift -- --dry-run              write nothing outside a temporary folder
 *   npm run orca-drift -- --report <file>        write the report to a file
 *
 * A GITHUB_TOKEN in the environment, when set, is used for GitHub's API only (a higher rate limit);
 * the scripts the bump runs never see it. See README.md, "How the Orca pin moves".
 */
import { realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { PENDING_RPC_METHODS } from "../../src/catalog/_shared/rpc-pending.js";
import { CLASSIFICATION_TABLE } from "../../src/catalog/classification-table.js";
import { defaultCheckoutDirectory, REPOSITORY_ROOT } from "../fetch-orca-source/orca-checkout.js";
import { loadEntries } from "../vendor-orca-client/entries.js";
import { type DriftArguments, parseDriftArguments, USAGE } from "./arguments.js";
import { type DriftDependencies, type DriftOutcome, type NotBumped, runDrift } from "./drift.js";
import { type MachinePath, NodeScriptRunner } from "./regeneration/child-scripts.js";
import { GitHubReleases } from "./release/github-releases.js";

/** The name the dry run gives its copy of the report, inside its folder. */
const DRY_RUN_REPORT = "report.md";

/** Each path that names this machine, as given and with links resolved, and its placeholder. */
function machinePaths(): MachinePath[] {
  const named = [
    { path: REPOSITORY_ROOT, placeholder: "<repository>" },
    { path: tmpdir(), placeholder: "<temp>" },
    { path: homedir(), placeholder: "~" },
  ];
  return named.flatMap((entry) => [entry, { ...entry, path: realpathSync(entry.path) }]);
}

/** The real repository, network and scripts. */
function realDependencies(): DriftDependencies {
  return {
    repositoryRoot: REPOSITORY_ROOT,
    temporaryParent: tmpdir(),
    releases: new GitHubReleases({ fetch, token: process.env.GITHUB_TOKEN }),
    startScripts: (context) => new NodeScriptRunner(context),
    entries: loadEntries(),
    classification: {
      operations: CLASSIFICATION_TABLE.map((row) => row.operation),
      pendingMethods: PENDING_RPC_METHODS,
    },
    sourceCache: (pin) => defaultCheckoutDirectory(pin),
    machinePaths: machinePaths(),
  };
}

/** The line printed when the pin does not move. */
function unmoved(outcome: NotBumped): string {
  if (outcome.kind === "up-to-date") {
    return `up to date: orca-pin.json already names ${outcome.release}`;
  }
  return `orca-pin.json names ${outcome.pinned}, newer than ${outcome.release}; nothing to do`;
}

/** Prints the outcome, and writes the report where it was asked for. */
function finish(outcome: DriftOutcome, args: DriftArguments): void {
  if (outcome.kind !== "bumped") {
    process.stdout.write(`orca-drift: ${unmoved(outcome)}.\n`);
    return;
  }
  if (outcome.workspace !== undefined) {
    writeFileSync(join(outcome.workspace, DRY_RUN_REPORT), outcome.report);
    process.stdout.write(`${outcome.report}\n`);
    process.stdout.write("orca-drift: dry run, nothing in the repository changed. ");
    process.stdout.write(`The copy and the report are in ${outcome.workspace}\n`);
    return;
  }
  if (args.reportFile === undefined) {
    process.stdout.write(`${outcome.report}\n`);
  } else {
    writeFileSync(args.reportFile, outcome.report);
  }
  process.stdout.write(`orca-drift: moved orca-pin.json from ${outcome.from} to ${outcome.to}.\n`);
}

/** Parses the command line and runs the bump. */
async function main(argv: readonly string[]): Promise<void> {
  const args = parseDriftArguments(argv);
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const options = { dryRun: args.dryRun, release: args.release };
  finish(await runDrift(options, realDependencies()), args);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`orca-drift: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
