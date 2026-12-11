/**
 * Assembles the generated catalog document and serializes it deterministically: fixed key order,
 * entries sorted by code unit, two-space indentation, a final newline, no timestamps and no
 * absolute paths.
 */
import {
  type CatalogDocument,
  CatalogDocumentSchema,
  type CliCommandEntry,
  type PreParserEntryPoint,
  type RpcCatalogDocument,
} from "../../src/catalog/catalog-entry.js";
import { compareCodeUnits } from "./command-entries.js";
import type { OrcaModules } from "./orca-modules.js";

/** The pinned release the document was generated from. */
export interface PinnedRelease {
  readonly version: string;
  readonly tag: string;
  readonly commit: string;
}

/** What a document is assembled from. */
export interface DocumentInput {
  readonly release: PinnedRelease;
  readonly modules: OrcaModules;
  readonly commands: readonly CliCommandEntry[];
  readonly preParserEntryPoints: readonly PreParserEntryPoint[];
}

/** Indentation of the serialized document. */
const JSON_INDENT = 2;

/**
 * Builds the document and checks it against its schema.
 *
 * @param input - The release, Orca's registry, the entries and the spec-less pre-parser commands.
 * @returns The document.
 * @throws Error when the document does not match {@link CatalogDocumentSchema}.
 */
export function buildCatalogDocument(input: DocumentInput): CatalogDocument {
  const { commands } = input;
  const document: CatalogDocument = {
    schemaVersion: 1,
    orca: { version: input.release.version, tag: input.release.tag, commit: input.release.commit },
    counts: {
      commands: commands.length,
      aliases: commands.reduce((total, entry) => total + entry.aliases.length, 0),
      hidden: commands.filter((entry) => entry.hidden).length,
      destructive: commands.filter((entry) => entry.destructive).length,
      localOnly: commands.filter((entry) => entry.localOnly.length > 0).length,
      preParserEntryPoints: input.preParserEntryPoints.length,
    },
    cli: {
      globalFlags: globalFlags(input.modules),
      preParserEntryPoints: [...input.preParserEntryPoints].sort((left, right) =>
        compareCodeUnits(left.name, right.name),
      ),
      commands: [...commands],
    },
  };
  return CatalogDocumentSchema.parse(document);
}

/** Orca's global flags, sorted: the value flags take a value, the rest are switches. */
function globalFlags(modules: OrcaModules): CatalogDocument["cli"]["globalFlags"] {
  const valueFlags = new Set(modules.globalValueFlags);
  return [...modules.globalFlags]
    .sort(compareCodeUnits)
    .map((name) => ({ name, takesValue: valueFlags.has(name), repeatable: false }));
}

/**
 * Serializes a document. Keys keep the order the builders wrote them in, so the text depends
 * only on the data.
 *
 * @param document - A built document: the CLI catalog or the runtime-method catalog.
 * @returns Its JSON text, with a final newline.
 */
export function serializeCatalogDocument(document: CatalogDocument | RpcCatalogDocument): string {
  return `${JSON.stringify(document, null, JSON_INDENT)}\n`;
}

/**
 * Lists the commands that have a handler but no spec, or a spec but no handler. Orca's dispatcher
 * needs both, so any result means the registry was read wrongly.
 *
 * @param modules - Orca's registry.
 * @returns Mismatched command names, sorted; empty when every spec has exactly one handler.
 */
export function findHandlerMismatches(modules: OrcaModules): string[] {
  const specNames = new Set(modules.commandSpecs.map((spec) => spec.path.join(" ")));
  const handlerKeys = new Set(modules.handlerGroups.flatMap((group) => group.keys));
  const missingHandlers = [...specNames].filter((name) => !handlerKeys.has(name));
  const missingSpecs = [...handlerKeys].filter((name) => !specNames.has(name));
  return [...missingHandlers, ...missingSpecs].sort(compareCodeUnits);
}
