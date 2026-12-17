/**
 * A preview of both catalogs at the new pin, for the bump's report only. The bump runs it only
 * when `npm run catalog` refused, which it does before building anything when Orca's CLI reaches
 * runtimes in a way its reviewed lists do not have: without the preview the report could not list
 * a single new, removed or unclassified operation until a person had reviewed those clients.
 *
 * It composes the catalog script's own builders in the order `scripts/build-catalog/main.ts` does
 * (`generateCatalogText` and `generateRpcCatalogText`), leaving out the reviewed-clients check and
 * the machine-path and example-value guards. Nothing it writes is committed: the report takes only
 * operation names and the names of fields that changed from it, and the pull request keeps the
 * catalogs as they were until `npm run catalog`, gates and all, writes them.
 *
 *   node --import tsx scripts/orca-drift/regeneration/catalog-preview.ts <output-directory>
 *
 * Run from the bump's copy of the repository, with the copy's pin and checkout.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadOrcaPin, type OrcaPin } from "../../../src/config/orca-pin.js";
import {
  buildCatalogDocument,
  findHandlerMismatches,
  serializeCatalogDocument,
} from "../../build-catalog/catalog-document.js";
import { buildCommandEntries } from "../../build-catalog/command-entries.js";
import {
  findPreParserCommands,
  findRefusingCommands,
  PARSER_CALL,
  PRE_PARSER_FILES,
} from "../../build-catalog/local-only.js";
import { loadOrcaModules } from "../../build-catalog/orca-modules.js";
import { buildMethodEntries } from "../../build-catalog/rpc/method-entries.js";
import { buildRpcCatalogDocument } from "../../build-catalog/rpc/rpc-document.js";
import { loadRpcRegistry } from "../../build-catalog/rpc/rpc-registry.js";
import { ensureOrcaCheckout, REPOSITORY_ROOT } from "../../fetch-orca-source/orca-checkout.js";
import { PREVIEW_FILES } from "../workspace.js";

/** Where Orca's package imports (only `zod`) resolve from, as in the catalog script. */
const NODE_MODULES = join(REPOSITORY_ROOT, "node_modules");

/** The CLI catalog's text, built as `generateCatalogText` in the catalog script builds it. */
async function previewCliText(pin: OrcaPin, checkout: string): Promise<string> {
  const modules = await loadOrcaModules(checkout, NODE_MODULES);
  if (findHandlerMismatches(modules).length > 0) {
    throw new Error("Orca's command specs and handlers disagree; the registry was misread.");
  }
  const read = (path: string) => readFileSync(join(checkout, path), "utf8");
  const preParser = findPreParserCommands([
    { file: PRE_PARSER_FILES.index, text: read(PRE_PARSER_FILES.index) },
    {
      file: PRE_PARSER_FILES.cliMain,
      text: read(PRE_PARSER_FILES.cliMain),
      parserCall: PARSER_CALL,
    },
  ]);
  const specNames = new Set(modules.commandSpecs.map((spec) => spec.path.join(" ")));
  const findings = {
    refusing: new Set(findRefusingCommands(modules.handlerGroups, read)),
    preParser: new Set(preParser.map((command) => command.name)),
  };
  const commands = buildCommandEntries(modules, findings);
  const preParserEntryPoints = preParser.filter((command) => !specNames.has(command.name));
  const document = buildCatalogDocument({ release: pin, modules, commands, preParserEntryPoints });
  return serializeCatalogDocument(document);
}

/** The runtime-method catalog's text, built as `generateRpcCatalogText` builds it. */
async function previewRpcText(pin: OrcaPin, checkout: string): Promise<string> {
  const registry = await loadRpcRegistry(checkout, NODE_MODULES);
  return serializeCatalogDocument(buildRpcCatalogDocument(pin, buildMethodEntries(registry)));
}

/** Writes both previews into the directory named on the command line. */
async function main(output: string | undefined): Promise<void> {
  if (output === undefined) {
    throw new Error("name the directory to write the previews to");
  }
  const pin = loadOrcaPin();
  const checkout = await ensureOrcaCheckout(pin);
  writeFileSync(join(output, PREVIEW_FILES.cli), await previewCliText(pin, checkout));
  writeFileSync(join(output, PREVIEW_FILES.rpc), await previewRpcText(pin, checkout));
  process.stdout.write("catalog-preview: wrote both previews\n");
}

try {
  await main(process.argv[2]);
} catch (error) {
  process.stderr.write(`catalog-preview: ${error instanceof Error ? error.message : "failed"}\n`);
  process.exitCode = 1;
}
