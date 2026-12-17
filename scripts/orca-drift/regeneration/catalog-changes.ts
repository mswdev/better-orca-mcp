/**
 * What a new Orca release changes in the catalogs, and what it leaves for a person to classify.
 * "Unclassified" is what the classification tests call it: a CLI command path, alias or pre-parser
 * entry point with no `cli:` row, and a runtime method with no `rpc:` row that is not on the pending
 * list (`src/catalog/classification-table.test.ts`, `src/catalog/_shared/rpc-pending.ts`). A row
 * whose operation the new release no longer has fails those tests too, so it is listed as well.
 */
import { createRpcCatalog, type RpcCatalog } from "../../../src/catalog/_shared/rpc-catalog.js";
import { type CliCatalog, createCliCatalog } from "../../../src/catalog/cli-catalog.js";

/** A CLI entry's field that only says where Orca registered the command among the others. */
const ORDER_FIELD = "order";

/** One catalog entry, as far as comparing entries needs it. */
export interface NamedEntry {
  readonly name: string;
}

/** A command or method present at both releases whose entry differs. */
export interface ChangedOperation {
  readonly name: string;
  /** The entry's fields that differ, in the entry's order. */
  readonly fields: readonly string[];
}

/** The changes on one surface: CLI commands or runtime methods. */
export interface SurfaceChanges {
  /** How many entries the old and the new catalog have. */
  readonly before: number;
  readonly after: number;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  /** Entries whose content differs, beyond their place in Orca's registration order. */
  readonly changed: readonly ChangedOperation[];
  /** How many entries differ only in their place in Orca's registration order. */
  readonly reorderedOnly: number;
}

/** The checked-in classification, as the comparison needs it. */
export interface ClassificationSnapshot {
  /** Every classified operation address (`cli:worktree list`, `rpc:git.diff`). */
  readonly operations: readonly string[];
  /** Runtime methods listed as pending (unclassified, and known to be). */
  readonly pendingMethods: readonly string[];
}

/** Both catalogs of one release. */
export interface CatalogPair {
  readonly cli: CliCatalog;
  readonly rpc: RpcCatalog;
}

/** Everything the bump reports about the catalogs. */
export interface CatalogChanges {
  readonly cli: SurfaceChanges;
  readonly rpc: SurfaceChanges;
  /** Operation addresses with no class at the new release. */
  readonly unclassified: readonly string[];
  /** Classified operation addresses the new release no longer has. */
  readonly staleRows: readonly string[];
}

/**
 * Reads both catalogs from their generated documents, checking each against its schema.
 *
 * @param documents - The CLI and runtime-method documents, as parsed JSON.
 * @returns The catalogs.
 * @throws Error when a document does not match its schema.
 */
export function readCatalogs(documents: { cli: unknown; rpc: unknown }): CatalogPair {
  return { cli: createCliCatalog(documents.cli), rpc: createRpcCatalog(documents.rpc) };
}

/**
 * Compares the old and the new release's catalogs and finds what the new one leaves unclassified.
 *
 * @param before - The committed catalogs.
 * @param after - The new release's catalogs.
 * @param classification - The checked-in classification.
 * @returns The changes.
 */
export function compareCatalogs(
  before: CatalogPair,
  after: CatalogPair,
  classification: ClassificationSnapshot,
): CatalogChanges {
  return {
    cli: compareEntries(before.cli.commands, after.cli.commands),
    rpc: compareEntries(before.rpc.methods, after.rpc.methods),
    unclassified: findUnclassified(after, classification),
    staleRows: findStaleRows(after, classification),
  };
}

/**
 * Compares two lists of entries by name.
 *
 * @param before - The old entries.
 * @param after - The new entries.
 * @returns Added and removed names, changed entries with their fields, and the reordered count.
 */
export function compareEntries<Entry extends NamedEntry>(
  before: readonly Entry[],
  after: readonly Entry[],
): SurfaceChanges {
  const old = new Map(before.map((entry) => [entry.name, entry]));
  const fresh = new Map(after.map((entry) => [entry.name, entry]));
  const kept = after.filter((entry) => old.has(entry.name));
  const differing = kept
    .map((entry) => ({ name: entry.name, fields: differingFields(old.get(entry.name), entry) }))
    .filter((change) => change.fields.length > 0);
  const isReorder = (change: ChangedOperation) =>
    change.fields.length === 1 && change.fields[0] === ORDER_FIELD;
  return {
    before: before.length,
    after: after.length,
    added: after.filter((entry) => !old.has(entry.name)).map((entry) => entry.name),
    removed: before.filter((entry) => !fresh.has(entry.name)).map((entry) => entry.name),
    changed: differing.filter((change) => !isReorder(change)),
    reorderedOnly: differing.filter(isReorder).length,
  };
}

/** The fields of two entries whose values differ, in the new entry's order. */
function differingFields(before: NamedEntry | undefined, after: NamedEntry): string[] {
  const old = (before ?? {}) as Record<string, unknown>;
  const fresh = after as unknown as Record<string, unknown>;
  const fields = [...new Set([...Object.keys(fresh), ...Object.keys(old)])];
  return fields.filter((field) => JSON.stringify(old[field]) !== JSON.stringify(fresh[field]));
}

/** Every operation address the new release has: commands, aliases, entry points and methods. */
function operationsOf(catalogs: CatalogPair): string[] {
  const entryPoints = catalogs.cli.document.cli.preParserEntryPoints.map((entry) => entry.name);
  return [
    ...[...catalogs.cli.names, ...entryPoints].map((name) => `cli:${name}`),
    ...catalogs.rpc.names.map((name) => `rpc:${name}`),
  ];
}

/**
 * The operations of a release that have no class, without the methods listed as pending.
 *
 * @param catalogs - The release's catalogs.
 * @param classification - The checked-in classification.
 * @returns Operation addresses, CLI first, each surface sorted.
 */
export function findUnclassified(
  catalogs: CatalogPair,
  classification: ClassificationSnapshot,
): string[] {
  const classified = new Set(classification.operations);
  const pending = new Set(classification.pendingMethods.map((name) => `rpc:${name}`));
  return operationsOf(catalogs).filter(
    (operation) => !classified.has(operation) && !pending.has(operation),
  );
}

/**
 * The classified operations a release no longer has.
 *
 * @param catalogs - The release's catalogs.
 * @param classification - The checked-in classification.
 * @returns Operation addresses, in the classification's order.
 */
export function findStaleRows(
  catalogs: CatalogPair,
  classification: ClassificationSnapshot,
): string[] {
  const present = new Set(operationsOf(catalogs));
  return classification.operations.filter((operation) => !present.has(operation));
}
