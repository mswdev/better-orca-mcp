/**
 * The bump, step by step: find the release, decide whether it is newer than the pin, download and
 * check its tarballs, write the new pin into a temporary copy of the repository, run the existing
 * scripts there, compare what they produced with the repository, and write the report. A dry run
 * stops there; a real run copies the new pin, and each output an unmodified script wrote, into the
 * repository. Nothing here classifies an operation or records a hash: those wait for a person.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOrcaPin, type OrcaPin } from "../../src/config/orca-pin.js";
import type { Entries } from "../vendor-orca-client/entries.js";
import {
  type CatalogPair,
  type ClassificationSnapshot,
  compareCatalogs,
  readCatalogs,
} from "./regeneration/catalog-changes.js";
import type {
  MachinePath,
  ScriptContext,
  ScriptResult,
  ScriptRunner,
} from "./regeneration/child-scripts.js";
import {
  findVendorDrift,
  recordCurrentHashes,
  type VendorDrift,
} from "./regeneration/vendor-changes.js";
import type { OrcaRelease, ReleaseSource } from "./release/github-releases.js";
import { buildPin, decideBump, releaseTag, serializePin } from "./release/pin.js";
import { checkTarballs, type TarballArchitecture, type TarballCheck } from "./release/tarballs.js";
import {
  type BundleReport,
  buildReport,
  type CatalogReport,
  type StepReport,
  type StepStatus,
} from "./report.js";
import {
  applyResults,
  BUNDLE_FILE,
  CATALOG_FILES,
  createWorkspace,
  ENTRIES_FILE,
  PIN_FILE,
  PREVIEW_FILES,
  type Workspace,
} from "./workspace.js";

/** Indentation of the entry list, as it is committed. */
const JSON_INDENT = 2;
/** The report's name for the candidate vendoring build. */
const CANDIDATE_TITLE = "Candidate vendored client, with the new hashes recorded in the copy only";
/** The report's name for the catalog preview, and how to run it. */
const PREVIEW_TITLE = "Catalog preview, without the reviewed-clients check";
const PREVIEW_COMMAND = "catalog-preview.ts";

/** What the person or the workflow asked for. */
export interface DriftOptions {
  /** Write nothing outside the temporary folder. */
  readonly dryRun: boolean;
  /** The release to bump to; Orca's latest when undefined. */
  readonly release: string | undefined;
}

/** Everything the bump reaches outside its own code; tests pass fakes. */
export interface DriftDependencies {
  /** The repository whose pin moves. */
  readonly repositoryRoot: string;
  /** Where the temporary folder is created. */
  readonly temporaryParent: string;
  readonly releases: ReleaseSource;
  /** Starts the runner of the repository's scripts in the temporary copy. */
  readonly startScripts: (context: ScriptContext) => ScriptRunner;
  /** The checked-in vendoring entry list. */
  readonly entries: Entries;
  /** The checked-in classification. */
  readonly classification: ClassificationSnapshot;
  /** Where a real run keeps the Orca checkout of a pin, so later checks reuse it. */
  readonly sourceCache: (pin: OrcaPin) => string;
  /** Paths to remove from the scripts' output. */
  readonly machinePaths: readonly MachinePath[];
}

/** The bump found nothing to do: the pin names the release, or a newer one. */
export interface NotBumped {
  readonly kind: "up-to-date" | "ahead";
  readonly pinned: string;
  readonly release: string;
}

/** The bump moved the pin (in the repository, or in a dry run's copy). */
export interface Bumped {
  readonly kind: "bumped";
  readonly from: string;
  readonly to: string;
  readonly report: string;
  /** The temporary folder a dry run leaves for inspection; undefined after a real run. */
  readonly workspace: string | undefined;
}

/** How the bump ended. */
export type DriftOutcome = NotBumped | Bumped;

/** One bump in progress. */
interface Bump {
  readonly pin: OrcaPin;
  readonly release: OrcaRelease;
  readonly options: DriftOptions;
  readonly dependencies: DriftDependencies;
}

/** What the regeneration produced; a script left undefined did not run. */
interface Regeneration {
  readonly source: ScriptResult;
  readonly vendor: ScriptResult | undefined;
  readonly catalog: ScriptResult | undefined;
  /** The vendoring script again, with the new hashes recorded in the copy, for the report. */
  readonly candidate: ScriptResult | undefined;
  /** The catalog preview, for the report. */
  readonly preview: ScriptResult | undefined;
  readonly vendorDrift: VendorDrift | undefined;
}

/**
 * Runs the bump.
 *
 * @param options - Dry run or real, and the release.
 * @param dependencies - The repository, the network and the scripts.
 * @returns Whether the pin moved, and the report when it did.
 * @throws Error when the release cannot be read, a tarball cannot be downloaded or its checksum
 *   differs from a published one. A script that fails does not throw: the report says so.
 */
export async function runDrift(
  options: DriftOptions,
  dependencies: DriftDependencies,
): Promise<DriftOutcome> {
  const pin = loadOrcaPin(join(dependencies.repositoryRoot, PIN_FILE));
  const { releases } = dependencies;
  const release =
    options.release === undefined
      ? await releases.latestRelease()
      : await releases.release(releaseTag(options.release));
  const decision = decideBump(pin, release.tag);
  if (decision !== "bump") {
    return { kind: decision, pinned: pin.tag, release: release.tag };
  }
  const workspace = createWorkspace(dependencies.repositoryRoot, dependencies.temporaryParent);
  try {
    const report = await bumpIn(workspace, { pin, release, options, dependencies });
    const kept = options.dryRun ? workspace.root : undefined;
    return { kind: "bumped", from: pin.tag, to: release.tag, report, workspace: kept };
  } finally {
    if (!options.dryRun) {
      rmSync(workspace.root, { recursive: true, force: true });
    }
  }
}

/** Writes the new pin into the copy, regenerates there, reports, and applies a real run. */
async function bumpIn(workspace: Workspace, bump: Bump): Promise<string> {
  const { repositoryRoot } = bump.dependencies;
  const { to, tarballs } = await writeNewPin(workspace, bump);
  const regeneration = await regenerate(workspace, { ...bump, pin: to });
  const report = buildReport({
    from: bump.pin,
    to,
    tarballs,
    steps: stepReports(regeneration),
    catalog: catalogReport(workspace, bump, regeneration),
    vendor: regeneration.vendorDrift,
    bundle: bundleReport(workspace, repositoryRoot, regeneration),
  });
  if (!bump.options.dryRun) {
    const outputs = { catalogs: isOk(regeneration.catalog), vendored: isOk(regeneration.vendor) };
    applyResults(workspace, repositoryRoot, outputs);
  }
  return report;
}

/** Reads the tag's commit, checks both tarballs, and writes the new pin into the copy. */
async function writeNewPin(
  workspace: Workspace,
  bump: Bump,
): Promise<{ to: OrcaPin; tarballs: TarballCheck[] }> {
  const { releases } = bump.dependencies;
  const commit = await releases.tagCommit(bump.release.tag);
  const directory = workspace.downloads;
  const tarballs = await checkTarballs(bump.pin, { releases, release: bump.release, directory });
  const to = buildPin(bump.pin, {
    tag: bump.release.tag,
    commit,
    checksums: { x64: tarballFor(tarballs, "x64"), arm64: tarballFor(tarballs, "arm64") },
  });
  writeFileSync(join(workspace.repository, PIN_FILE), serializePin(to));
  return { to, tarballs };
}

/** One architecture's tarball check. */
function tarballFor(
  tarballs: readonly TarballCheck[],
  architecture: TarballArchitecture,
): TarballCheck {
  const tarball = tarballs.find((check) => check.architecture === architecture);
  if (tarball === undefined) {
    throw new Error(`No ${architecture} tarball was checked.`);
  }
  return tarball;
}

/** True when the script ran and succeeded. */
function isOk(result: ScriptResult | undefined): boolean {
  return result?.ok === true;
}

/** Starts the scripts in the copy, with the Orca checkout for the new pin. */
function startScripts(workspace: Workspace, bump: Bump): { runner: ScriptRunner; source: string } {
  const { dependencies } = bump;
  const source = bump.options.dryRun
    ? join(workspace.root, `orca-${bump.pin.commit}`)
    : dependencies.sourceCache(bump.pin);
  const runner = dependencies.startScripts({
    repository: workspace.repository,
    orcaSource: source,
    temporary: workspace.temporary,
    machinePaths: [
      ...dependencies.machinePaths,
      { path: workspace.root, placeholder: "<bump folder>" },
    ],
  });
  return { runner, source };
}

/**
 * Fetches Orca's source and runs the vendoring and catalog scripts in the copy; for the report,
 * a candidate vendoring build when vendoring refused, and the catalog preview when the catalog
 * script refused.
 */
async function regenerate(workspace: Workspace, bump: Bump): Promise<Regeneration> {
  const { runner, source: checkout } = startScripts(workspace, bump);
  const source = await runner.run("fetch-source");
  if (!source.ok) {
    const notRun = { vendor: undefined, catalog: undefined, candidate: undefined };
    return { source, ...notRun, preview: undefined, vendorDrift: undefined };
  }
  const read = (module: string) => readFileSync(join(checkout, module), "utf8");
  const vendorDrift = findVendorDrift(bump.dependencies.entries, read);
  const vendor = await runner.run("vendor");
  const catalog = await runner.run("catalog");
  const candidate = vendor.ok
    ? undefined
    : await runCandidate(workspace, { runner, entries: bump.dependencies.entries, vendorDrift });
  const preview = catalog.ok ? undefined : await runner.run("catalog-preview", [workspace.preview]);
  return { source, vendor, catalog, candidate, preview, vendorDrift };
}

/** What a candidate vendoring build needs. */
interface Candidate {
  readonly runner: ScriptRunner;
  readonly entries: Entries;
  readonly vendorDrift: VendorDrift;
}

/**
 * Runs the vendoring script once more with every new hash and fingerprint recorded in the copy's
 * entry list, then puts the copy's list back. It only tells the report whether the bundle's bytes
 * change; its output is never applied. Skipped when no entry changed: it would fail the same way.
 */
async function runCandidate(
  workspace: Workspace,
  candidate: Candidate,
): Promise<ScriptResult | undefined> {
  const { vendorDrift } = candidate;
  if (vendorDrift.watched.length === 0 && vendorDrift.declarations.length === 0) {
    return undefined;
  }
  const file = join(workspace.repository, ENTRIES_FILE);
  const original = readFileSync(file, "utf8");
  const recorded = recordCurrentHashes(candidate.entries, vendorDrift);
  writeFileSync(file, `${JSON.stringify(recorded, null, JSON_INDENT)}\n`);
  try {
    return await candidate.runner.run("vendor");
  } finally {
    writeFileSync(file, original);
  }
}

/** How a script run ended, in the report's words. */
function stepStatus(result: ScriptResult | undefined): StepStatus {
  if (result === undefined) {
    return "not run";
  }
  return result.ok ? "done" : "failed";
}

/** The steps, as the report lists them: the scripts first, then any run for the report only. */
function stepReports(regeneration: Regeneration): StepReport[] {
  const step = (title: string, command: string, result: ScriptResult | undefined) => ({
    title,
    command,
    status: stepStatus(result),
    output: result?.output ?? "",
    reportOnly: false,
  });
  const scripts = [
    step("Fetch Orca's source at the new commit", "npm run orca-source", regeneration.source),
    step("Regenerate the vendored client", "npm run vendor", regeneration.vendor),
    step("Regenerate the catalogs", "npm run catalog", regeneration.catalog),
  ];
  const reportOnly = [
    step(CANDIDATE_TITLE, "npm run vendor", regeneration.candidate),
    step(PREVIEW_TITLE, PREVIEW_COMMAND, regeneration.preview),
  ]
    .filter((entry) => entry.status !== "not run")
    .map((entry) => ({ ...entry, reportOnly: true }));
  return [...scripts, ...reportOnly];
}

/** The catalog changes: from the regenerated catalogs, or else the preview, or else none. */
function catalogReport(
  workspace: Workspace,
  bump: Bump,
  regeneration: Regeneration,
): CatalogReport | undefined {
  const { repositoryRoot, classification } = bump.dependencies;
  const before = readCatalogPair(repositoryRoot, CATALOG_FILES);
  if (isOk(regeneration.catalog)) {
    const after = readCatalogPair(workspace.repository, CATALOG_FILES);
    return { changes: compareCatalogs(before, after, classification), fromPreview: false };
  }
  if (isOk(regeneration.preview)) {
    const after = readCatalogPair(workspace.preview, PREVIEW_FILES);
    return { changes: compareCatalogs(before, after, classification), fromPreview: true };
  }
  return undefined;
}

/** Both catalogs from a directory. */
function readCatalogPair(directory: string, files: { cli: string; rpc: string }): CatalogPair {
  const read = (file: string): unknown => JSON.parse(readFileSync(join(directory, file), "utf8"));
  return readCatalogs({ cli: read(files.cli), rpc: read(files.rpc) });
}

/** Which build says whether the bundle changes: the regenerated one, else the candidate. */
function bundleSource(regeneration: Regeneration): BundleReport["source"] {
  if (isOk(regeneration.vendor)) {
    return "regenerated";
  }
  return isOk(regeneration.candidate) ? "candidate" : undefined;
}

/** Whether the bundle's bytes change, from the regenerated bundle or else the candidate. */
function bundleReport(
  workspace: Workspace,
  repositoryRoot: string,
  regeneration: Regeneration,
): BundleReport {
  const source = bundleSource(regeneration);
  if (source === undefined) {
    return { status: "unknown", source };
  }
  const before = readFileSync(join(repositoryRoot, BUNDLE_FILE));
  const after = readFileSync(join(workspace.repository, BUNDLE_FILE));
  return { status: before.equals(after) ? "unchanged" : "changed", source };
}
