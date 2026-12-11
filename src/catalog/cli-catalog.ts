import {
  type CatalogDocument,
  CatalogDocumentSchema,
  type CliCommandEntry,
  type PreParserEntryPoint,
} from "./catalog-entry.js";
// The generated catalog, inlined by the bundler like `orca-pin.json`: no file is read at run time.
import GENERATED_DOCUMENT from "./generated/orca-cli-catalog.json" with { type: "json" };
import type { OperationAddress } from "./operation.js";

/**
 * The CLI commands Orca registers at the pinned release, from the generated catalog. This is the
 * only module that reads the generated file.
 */
export interface CliCatalog {
  /** The whole document, as generated. */
  readonly document: CatalogDocument;
  /** Every command, sorted by name. */
  readonly commands: readonly CliCommandEntry[];
  /** Every name a command answers to: canonical names and aliases, sorted. */
  readonly names: readonly string[];
  /**
   * Finds a command by its name or one of its aliases.
   *
   * @param name - Command words joined by single spaces, for example `worktree remove`.
   * @returns The command (canonical for an alias), or `undefined`.
   */
  findCommand(name: string): CliCommandEntry | undefined;
  /**
   * Finds an entry point Orca runs before its parser that has no command spec.
   *
   * @param name - Command words joined by single spaces.
   * @returns The entry point, or `undefined`.
   */
  findPreParserEntryPoint(name: string): PreParserEntryPoint | undefined;
}

/**
 * Builds a catalog from a document, checking it against its schema.
 *
 * @param document - A generated catalog document; the checked-in one by default.
 * @returns The catalog.
 * @throws Error when the document breaks the schema or two commands answer to the same name.
 */
export function createCliCatalog(document: unknown = GENERATED_DOCUMENT): CliCatalog {
  const parsed = CatalogDocumentSchema.parse(document);
  const byName = new Map<string, CliCommandEntry>();
  for (const command of parsed.cli.commands) {
    for (const name of [command.name, ...command.aliases]) {
      if (byName.has(name)) {
        throw new Error(`Two catalog commands answer to ${name}`);
      }
      byName.set(name, command);
    }
  }
  const entryPoints = new Map(parsed.cli.preParserEntryPoints.map((entry) => [entry.name, entry]));
  return {
    document: parsed,
    commands: parsed.cli.commands,
    names: [...byName.keys()].sort(),
    findCommand: (name) => byName.get(name),
    findPreParserEntryPoint: (name) => entryPoints.get(name),
  };
}

/** The catalog over the checked-in document, built once. */
const CHECKED_IN_CATALOG = createCliCatalog();

/**
 * The catalog the server uses: the checked-in document.
 *
 * @returns The shared catalog.
 */
export function getCliCatalog(): CliCatalog {
  return CHECKED_IN_CATALOG;
}

/**
 * Finds the catalog command an operation names. Only `cli:` operations have entries today.
 *
 * @param address - The operation.
 * @param catalog - The catalog to read; the checked-in one by default.
 * @returns The command (canonical for an alias), or `undefined`.
 */
export function findCliCommand(
  address: OperationAddress,
  catalog: CliCatalog = CHECKED_IN_CATALOG,
): CliCommandEntry | undefined {
  return address.surface === "cli" ? catalog.findCommand(address.name) : undefined;
}
