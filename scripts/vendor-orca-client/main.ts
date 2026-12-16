/**
 * Regenerates the vendored Orca client in `src/backend/native/vendored/` from a checkout of Orca
 * at the pinned commit (see scripts/fetch-orca-source). Every check must pass before anything is
 * written.
 *
 *   npm run vendor          regenerate the vendored directory
 *   npm run vendor:check    regenerate into a temp directory and fail unless it is identical
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadOrcaPin } from "../../src/config/orca-pin.js";
import { ensureOrcaCheckout, REPOSITORY_ROOT } from "../fetch-orca-source/orca-checkout.js";
import { checkBundle } from "./checks/bundle-checks.js";
import { buildClientBundle } from "./client-bundle.js";
import { loadEntries } from "./entries.js";
import { readLockedExternals } from "./locked-versions.js";
import { readRegistry } from "./streaming-methods.js";
import {
  assertFingerprints,
  compareDirectories,
  vendoredFiles,
  writeVendoredFiles,
} from "./vendored-files.js";
import { assertWatchedSources } from "./watched-sources.js";

/** The only directory this script writes to inside the repository. */
const VENDORED_DIRECTORY = join(REPOSITORY_ROOT, "src", "backend", "native", "vendored");

/** Builds and checks every vendored file, in memory. */
async function generate(): Promise<Map<string, string>> {
  const pin = loadOrcaPin();
  const checkout = await ensureOrcaCheckout(pin);
  const entries = loadEntries();
  assertFingerprints(checkout, entries);
  assertWatchedSources(checkout, entries.watched);
  const bundle = await buildClientBundle(checkout, entries.bundled, pin);
  const problems = checkBundle(bundle, { checkout, repositoryRoot: REPOSITORY_ROOT });
  if (problems.length > 0) {
    throw new Error(`the bundle failed its checks:\n  ${problems.join("\n  ")}`);
  }
  const externals = readLockedExternals({ checkout, repositoryRoot: REPOSITORY_ROOT });
  const registry = await readRegistry(checkout, join(REPOSITORY_ROOT, "node_modules"));
  return vendoredFiles({ pin, checkout, entries, bundle, externals, registry });
}

/** Regenerates into a temp directory and compares it with the committed one. */
async function check(): Promise<void> {
  const files = await generate();
  const scratch = mkdtempSync(join(tmpdir(), "vendor-orca-client-"));
  try {
    writeVendoredFiles(scratch, files);
    const differences = compareDirectories(VENDORED_DIRECTORY, scratch);
    if (differences.length > 0) {
      throw new Error(
        `the vendored directory is stale; run npm run vendor:\n  ${differences.join("\n  ")}`,
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  process.stdout.write("vendor-orca-client: the vendored directory matches a fresh generation\n");
}

/** Regenerates the vendored directory. */
async function vendor(): Promise<void> {
  writeVendoredFiles(VENDORED_DIRECTORY, await generate());
  process.stdout.write("vendor-orca-client: regenerated src/backend/native/vendored\n");
}

try {
  await (process.argv.includes("--check") ? check() : vendor());
} catch (error) {
  process.stderr.write(`vendor-orca-client: ${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
