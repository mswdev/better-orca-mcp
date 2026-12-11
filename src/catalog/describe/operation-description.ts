import { type BackendHandling, describeBackendHandling } from "../backend-handling.js";
import type { CliCommandEntry, PreParserEntryPoint } from "../catalog-entry.js";
import type { ArgumentRule, ClassificationEntry } from "../classification-row.js";
import { CLASSIFICATION_TABLE } from "../classification-table.js";
import { type CliCatalog, getCliCatalog } from "../cli-catalog.js";
import { CURATED_OPERATIONS } from "../curated-operations.js";
import {
  findLocalPathFlags,
  isBackendPinnedFileFlag,
  type LocalPathFlag,
} from "../local-path-flags.js";
import {
  formatOperationAddress,
  type OperationAddress,
  type OperationClass,
} from "../operation.js";
import { findOperationNotes, type OperationNote } from "./operation-notes.js";

/** Everything the catalog knows about one operation. */
export interface OperationDescription {
  /** The canonical address, such as `cli:worktree rm`, even when an alias was asked for. */
  readonly address: string;
  /** The address as asked for. */
  readonly requested: string;
  /** The class, or undefined when the operation is unclassified (it then needs the `full` tier). */
  readonly operationClass: OperationClass | undefined;
  /** Why it has that class, when it has one. */
  readonly classReason: string | undefined;
  /**
   * Which calls keep that class: the plain flags, each with its reason, the other flags, and the
   * stricter class every other call has. Undefined when every call has the operation's class.
   */
  readonly argumentRule: ArgumentRule | undefined;
  /** True when a curated tool calls it. */
  readonly curated: boolean;
  /** The command's catalog entry; undefined for an entry point Orca runs before its parser. */
  readonly command: CliCommandEntry | undefined;
  /** The pre-parser entry point, for one of those. */
  readonly preParserEntryPoint: PreParserEntryPoint | undefined;
  /** How the backend treats it. */
  readonly backend: BackendHandling;
  /** Flags the CLI opens as paths on the machine running this server. */
  readonly localPathFlags: readonly LocalPathFlag[];
  /** Facts the class and flags do not show, such as a side effect on this server's machine. */
  readonly notes: readonly OperationNote[];
}

/** Where a description's facts come from; the checked-in sources by default. */
export interface DescriptionSources {
  /** The generated CLI catalog. */
  readonly catalog: CliCatalog;
  /** The classification table. */
  readonly table: readonly ClassificationEntry[];
  /** The operations curated tools call. */
  readonly curated: readonly OperationAddress[];
}

const CHECKED_IN_SOURCES: DescriptionSources = {
  catalog: getCliCatalog(),
  table: CLASSIFICATION_TABLE,
  curated: CURATED_OPERATIONS,
};

/** The canonical name a CLI name answers to, or undefined when the catalog has neither. */
function canonicalName(catalog: CliCatalog, name: string): string | undefined {
  return catalog.findCommand(name)?.name ?? catalog.findPreParserEntryPoint(name)?.name;
}

/** True when a command accepts a flag the backend's paired-target file pin refuses. */
function hasPinnedFileFlag(command: CliCommandEntry | undefined): boolean {
  return command?.flags.some((flag) => isBackendPinnedFileFlag(flag.name)) ?? false;
}

/**
 * Describes an operation by address. An alias resolves to its canonical command.
 *
 * @param address - The operation, for example `{ surface: "cli", name: "worktree remove" }`.
 * @param sources - The catalog, classification table and curated list to read.
 * @returns The description, or undefined for an unknown name or an `rpc:` address (no RPC
 *   catalog exists yet).
 */
export function describeOperation(
  address: OperationAddress,
  sources: DescriptionSources = CHECKED_IN_SOURCES,
): OperationDescription | undefined {
  const name = address.surface === "cli" ? canonicalName(sources.catalog, address.name) : undefined;
  if (name === undefined) {
    return undefined;
  }
  const canonical = formatOperationAddress({ surface: "cli", name });
  const row = sources.table.find((candidate) => candidate.operation === canonical);
  const command = sources.catalog.findCommand(name);
  return {
    address: canonical,
    requested: formatOperationAddress(address),
    operationClass: row?.operationClass,
    classReason: row?.reason,
    argumentRule: row?.argumentRule,
    curated: sources.curated.some((curated) => formatOperationAddress(curated) === canonical),
    command,
    preParserEntryPoint: sources.catalog.findPreParserEntryPoint(name),
    backend: describeBackendHandling(name, row?.operationClass, hasPinnedFileFlag(command)),
    localPathFlags: findLocalPathFlags(name),
    notes: findOperationNotes(command),
  };
}
