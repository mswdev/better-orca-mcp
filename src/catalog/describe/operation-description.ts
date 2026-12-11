import { getRpcCatalog, type RpcCatalog } from "../_shared/rpc-catalog.js";
import { findParameterReach } from "../_shared/rpc-parameters/parameter-reach.js";
import type { RpcParameterReach } from "../_shared/rpc-parameters/reach-row.js";
import { type BackendHandling, describeBackendHandling } from "../backend-handling.js";
import type { CliCommandEntry, PreParserEntryPoint, RpcMethodEntry } from "../catalog-entry.js";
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
  /** The runtime method's catalog entry, with its parameters; undefined for a CLI command. */
  readonly method: RpcMethodEntry | undefined;
  /**
   * What the runtime method's parameters reach: selectors, paths, secrets, commands and the
   * switches that raise its class. Empty for a CLI command and for a method with none recorded.
   */
  readonly parameterReach: readonly RpcParameterReach[];
}

/** Where a description's facts come from; the checked-in sources by default. */
export interface DescriptionSources {
  /** The generated CLI catalog. */
  readonly catalog: CliCatalog;
  /** The classification table. */
  readonly table: readonly ClassificationEntry[];
  /** The operations curated tools call. */
  readonly curated: readonly OperationAddress[];
  /** The generated runtime-method catalog; the checked-in one when absent. */
  readonly rpcCatalog?: RpcCatalog;
}

/** The parameters the native backend refuses on every runtime method. */
const ANOTHER_RUNTIME_REFUSAL =
  "a parameter whose name holds `host` and whose value names another runtime (`runtime:<id>`)";

/**
 * How the native backend treats a runtime method that answers once, copied from `src/backend/`
 * because the catalog sits below the backend in the layer order. It refuses parameters that name
 * another runtime as the execution host (`checkRequest` in
 * `src/backend/native/backend/request-checks.ts`) and adds nothing. No method is refused outright,
 * and none is `self`, so none is refused on a paired target.
 */
export const RPC_BACKEND_HANDLING: BackendHandling = {
  alwaysRefused: false,
  refusedOnPairedTargets: false,
  refusedArguments: [ANOTHER_RUNTIME_REFUSAL],
  addedFlags: [],
};

/**
 * How the native backend treats a runtime method that streams: as {@link RPC_BACKEND_HANDLING},
 * and it refuses a plain call, since a stream is reached only by subscribing, and a subscription
 * on the local target, whose socket answers single calls only (`NativeBackend` in
 * `src/backend/native/backend/native-backend.ts`).
 */
export const RPC_STREAM_BACKEND_HANDLING: BackendHandling = {
  ...RPC_BACKEND_HANDLING,
  refusedArguments: [
    ANOTHER_RUNTIME_REFUSAL,
    "a plain call: it streams, so it is reached only by subscribing, and only on a paired target",
  ],
};

const CHECKED_IN_SOURCES: DescriptionSources = {
  catalog: getCliCatalog(),
  table: CLASSIFICATION_TABLE,
  curated: CURATED_OPERATIONS,
};

/** The canonical name a CLI name answers to, or undefined when the catalog has neither. */
function canonicalName(catalog: CliCatalog, name: string): string | undefined {
  return catalog.findCommand(name)?.name ?? catalog.findPreParserEntryPoint(name)?.name;
}

/** True when a curated tool calls the operation at this canonical address. */
function isCurated(sources: DescriptionSources, canonical: string): boolean {
  return sources.curated.some((curated) => formatOperationAddress(curated) === canonical);
}

/** True when a command accepts a flag the backend's paired-target file pin refuses. */
function hasPinnedFileFlag(command: CliCommandEntry | undefined): boolean {
  return command?.flags.some((flag) => isBackendPinnedFileFlag(flag.name)) ?? false;
}

/**
 * Describes an operation by address. An alias resolves to its canonical command; a runtime method
 * has no aliases.
 *
 * @param address - The operation, for example `{ surface: "cli", name: "worktree remove" }` or
 *   `{ surface: "rpc", name: "git.diff" }`.
 * @param sources - The catalogs, classification table and curated list to read.
 * @returns The description, or undefined for a name neither catalog has.
 */
export function describeOperation(
  address: OperationAddress,
  sources: DescriptionSources = CHECKED_IN_SOURCES,
): OperationDescription | undefined {
  return address.surface === "rpc"
    ? describeMethod(address, sources)
    : describeCommand(address, sources);
}

/** Describes a runtime method, or undefined for a name the runtime-method catalog lacks. */
function describeMethod(
  address: OperationAddress,
  sources: DescriptionSources,
): OperationDescription | undefined {
  const method = (sources.rpcCatalog ?? getRpcCatalog()).findMethod(address.name);
  if (method === undefined) {
    return undefined;
  }
  const canonical = formatOperationAddress(address);
  const row = sources.table.find((candidate) => candidate.operation === canonical);
  return {
    address: canonical,
    requested: canonical,
    operationClass: row?.operationClass,
    classReason: row?.reason,
    argumentRule: undefined,
    curated: isCurated(sources, canonical),
    command: undefined,
    preParserEntryPoint: undefined,
    backend: method.streaming ? RPC_STREAM_BACKEND_HANDLING : RPC_BACKEND_HANDLING,
    localPathFlags: [],
    notes: [],
    method,
    parameterReach: findParameterReach(method.name),
  };
}

/** Describes a CLI command or pre-parser entry point, or undefined for a name the catalog lacks. */
function describeCommand(
  address: OperationAddress,
  sources: DescriptionSources,
): OperationDescription | undefined {
  const name = canonicalName(sources.catalog, address.name);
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
    curated: isCurated(sources, canonical),
    command,
    preParserEntryPoint: sources.catalog.findPreParserEntryPoint(name),
    backend: describeBackendHandling(name, row?.operationClass, hasPinnedFileFlag(command)),
    localPathFlags: findLocalPathFlags(name),
    notes: findOperationNotes(command),
    method: undefined,
    parameterReach: [],
  };
}
