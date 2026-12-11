/**
 * Generates the operation catalog from Orca's own command registry at the pinned commit.
 *
 *   npm run catalog          writes src/catalog/generated/orca-cli-catalog.json
 *   npm run catalog:check    regenerates into a temporary directory and fails unless the result is
 *                            byte-identical to the committed file
 *
 * The Orca checkout comes from scripts/fetch-orca-source (BETTER_ORCA_MCP_ORCA_SOURCE_DIR names an
 * existing one). The checkout is only read.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { loadOrcaPin } from "../../src/config/orca-pin.js";
import { ensureOrcaCheckout, REPOSITORY_ROOT } from "../fetch-orca-source/orca-checkout.js";
import {
  buildCatalogDocument,
  findHandlerMismatches,
  serializeCatalogDocument,
} from "./catalog-document.js";
import { buildCommandEntries } from "./command-entries.js";
import { assertOnlyExampleValues } from "./example-values.js";
import {
  findPreParserCommands,
  findRefusingCommands,
  PARSER_CALL,
  PRE_PARSER_FILES,
} from "./local-only.js";
import { assertNoMachinePaths } from "./machine-paths.js";
import { loadOrcaModules, type OrcaModules } from "./orca-modules.js";

/** The committed catalog, relative to this repository. */
export const CATALOG_FILE = join("src", "catalog", "generated", "orca-cli-catalog.json");
/** The flag that compares instead of writing. */
const CHECK_FLAG = "--check";

/** Commands Orca treats as local-only that its spec does not say, from its source text. */
function findLocalOnly(modules: OrcaModules, read: (path: string) => string) {
  const preParser = findPreParserCommands([
    { file: PRE_PARSER_FILES.index, text: read(PRE_PARSER_FILES.index) },
    {
      file: PRE_PARSER_FILES.cliMain,
      text: read(PRE_PARSER_FILES.cliMain),
      parserCall: PARSER_CALL,
    },
  ]);
  const specNames = new Set(modules.commandSpecs.map((spec) => spec.path.join(" ")));
  return {
    findings: {
      refusing: new Set(findRefusingCommands(modules.handlerGroups, read)),
      preParser: new Set(preParser.map((command) => command.name)),
    },
    preParserEntryPoints: preParser.filter((command) => !specNames.has(command.name)),
  };
}

/** Generates the catalog's text from the pinned checkout. */
async function generateCatalogText(): Promise<{ text: string; sourceDirectory: string }> {
  const pin = loadOrcaPin();
  const sourceDirectory = await ensureOrcaCheckout(pin);
  const modules = await loadOrcaModules(sourceDirectory, join(REPOSITORY_ROOT, "node_modules"));
  const mismatches = findHandlerMismatches(modules);
  if (mismatches.length > 0) {
    throw new Error(`Specs and handlers disagree for ${mismatches.length} commands.`);
  }
  const read = (path: string) => readFileSync(join(sourceDirectory, path), "utf8");
  const { findings, preParserEntryPoints } = findLocalOnly(modules, read);
  const commands = buildCommandEntries(modules, findings);
  const document = buildCatalogDocument({ release: pin, modules, commands, preParserEntryPoints });
  return { text: serializeCatalogDocument(document), sourceDirectory };
}

/** Every path that names this machine, with symbolic links resolved too. */
function machinePaths(sourceDirectory: string): string[] {
  const paths = [homedir(), tmpdir(), sourceDirectory, REPOSITORY_ROOT];
  return [...new Set([...paths, ...paths.map((path) => realpathSync(path))])];
}

/** Writes the text to a fresh temporary directory and compares it with the committed file. */
function checkAgainstCommitted(text: string): boolean {
  const directory = mkdtempSync(join(tmpdir(), "better-orca-mcp-catalog-"));
  try {
    const regenerated = join(directory, "orca-cli-catalog.json");
    writeFileSync(regenerated, text);
    const committed = readFileSync(join(REPOSITORY_ROOT, CATALOG_FILE));
    return readFileSync(regenerated).equals(committed);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Generates, guards and then writes or checks the catalog. */
async function main(argv: readonly string[]): Promise<void> {
  const { text, sourceDirectory } = await generateCatalogText();
  assertNoMachinePaths(text, {
    paths: machinePaths(sourceDirectory),
    userName: userInfo().username,
  });
  assertOnlyExampleValues(text);
  if (!argv.includes(CHECK_FLAG)) {
    writeFileSync(join(REPOSITORY_ROOT, CATALOG_FILE), text);
    process.stdout.write(`Wrote ${CATALOG_FILE}\n`);
    return;
  }
  if (!checkAgainstCommitted(text)) {
    throw new Error(`${CATALOG_FILE} is stale; run npm run catalog and commit the result.`);
  }
  process.stdout.write(`${CATALOG_FILE} is up to date\n`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`build-catalog: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
