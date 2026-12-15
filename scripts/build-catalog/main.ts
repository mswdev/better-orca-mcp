/**
 * Generates the operation catalog from Orca's own command registry at the pinned commit.
 *
 *   npm run catalog          writes src/catalog/generated/orca-cli-catalog.json (CLI commands) and
 *                            src/catalog/generated/orca-rpc-catalog.json (runtime methods)
 *   npm run catalog:check    regenerates into a temporary directory and fails unless each result is
 *                            byte-identical to its committed file
 *
 * Both first check that every runtime client Orca's CLI builds is on the reviewed list
 * (runtime-clients.ts), and fail naming each one that is not, or that is gone.
 *
 * The Orca checkout comes from scripts/fetch-orca-source (BETTER_ORCA_MCP_ORCA_SOURCE_DIR names an
 * existing one). The checkout is only read.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { loadOrcaPin, type OrcaPin } from "../../src/config/orca-pin.js";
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
import { assertNoMachinePaths, listMachinePaths } from "./machine-paths.js";
import { loadOrcaModules, type OrcaModules } from "./orca-modules.js";
import { buildMethodEntries } from "./rpc/method-entries.js";
import { buildRpcCatalogDocument } from "./rpc/rpc-document.js";
import { loadRpcRegistry } from "./rpc/rpc-registry.js";
import { readOrcaCliSources } from "./runtime-client-scan.js";
import { assertRuntimeClientsReviewed } from "./runtime-clients.js";

/** The committed CLI catalog, relative to this repository. */
export const CATALOG_FILE = join("src", "catalog", "generated", "orca-cli-catalog.json");
/** The committed runtime-method catalog, relative to this repository. */
export const RPC_CATALOG_FILE = join("src", "catalog", "generated", "orca-rpc-catalog.json");
/** Where Orca's package imports (only `zod`) resolve from. */
const NODE_MODULES = join(REPOSITORY_ROOT, "node_modules");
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

/** One generated file: where it is committed and its fresh text. */
interface GeneratedFile {
  readonly file: string;
  readonly text: string;
}

/** Generates the CLI catalog's text from the pinned checkout. */
async function generateCatalogText(pin: OrcaPin, sourceDirectory: string): Promise<string> {
  const modules = await loadOrcaModules(sourceDirectory, NODE_MODULES);
  const mismatches = findHandlerMismatches(modules);
  if (mismatches.length > 0) {
    throw new Error(`Specs and handlers disagree for ${mismatches.length} commands.`);
  }
  const read = (path: string) => readFileSync(join(sourceDirectory, path), "utf8");
  const { findings, preParserEntryPoints } = findLocalOnly(modules, read);
  const commands = buildCommandEntries(modules, findings);
  const document = buildCatalogDocument({ release: pin, modules, commands, preParserEntryPoints });
  return serializeCatalogDocument(document);
}

/** Generates the runtime-method catalog's text from the pinned checkout. */
async function generateRpcCatalogText(pin: OrcaPin, sourceDirectory: string): Promise<string> {
  const registry = await loadRpcRegistry(sourceDirectory, NODE_MODULES);
  const document = buildRpcCatalogDocument(pin, buildMethodEntries(registry));
  return serializeCatalogDocument(document);
}

/** Every path that names this machine, with symbolic links resolved too. */
function machinePaths(sourceDirectory: string): string[] {
  const directories = {
    home: homedir(),
    temporary: tmpdir(),
    checkout: sourceDirectory,
    repository: REPOSITORY_ROOT,
  };
  return listMachinePaths(directories, (path) => realpathSync(path));
}

/** Writes the text to a fresh temporary directory and compares it with the committed file. */
function matchesCommitted(generated: GeneratedFile): boolean {
  const directory = mkdtempSync(join(tmpdir(), "better-orca-mcp-catalog-"));
  try {
    const regenerated = join(directory, basename(generated.file));
    writeFileSync(regenerated, generated.text);
    const committed = readFileSync(join(REPOSITORY_ROOT, generated.file));
    return readFileSync(regenerated).equals(committed);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Checks the reviewed runtime clients, then generates both catalogs and refuses either if it names
 * this machine or holds an unlisted value.
 */
async function generateGuarded(): Promise<GeneratedFile[]> {
  const pin = loadOrcaPin();
  const sourceDirectory = await ensureOrcaCheckout(pin);
  assertRuntimeClientsReviewed(readOrcaCliSources(sourceDirectory));
  const generated = [
    { file: CATALOG_FILE, text: await generateCatalogText(pin, sourceDirectory) },
    { file: RPC_CATALOG_FILE, text: await generateRpcCatalogText(pin, sourceDirectory) },
  ];
  const machine = { paths: machinePaths(sourceDirectory), userName: userInfo().username };
  for (const { text } of generated) {
    assertNoMachinePaths(text, machine);
    assertOnlyExampleValues(text);
  }
  return generated;
}

/** Generates, guards and then writes or checks the catalogs. */
async function main(argv: readonly string[]): Promise<void> {
  const generated = await generateGuarded();
  if (!argv.includes(CHECK_FLAG)) {
    for (const { file, text } of generated) {
      writeFileSync(join(REPOSITORY_ROOT, file), text);
      process.stdout.write(`Wrote ${file}\n`);
    }
    return;
  }
  const stale = generated.filter((output) => !matchesCommitted(output)).map(({ file }) => file);
  if (stale.length > 0) {
    throw new Error(`Stale: ${stale.join(", ")}; run npm run catalog and commit the result.`);
  }
  process.stdout.write(`Up to date: ${generated.map(({ file }) => file).join(", ")}\n`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`build-catalog: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
