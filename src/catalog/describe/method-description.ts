import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { findParameterReach } from "../_shared/rpc-parameters/parameter-reach.js";
import type { RpcParameterReach } from "../_shared/rpc-parameters/reach-row.js";
import type { BackendHandling } from "../backend-handling.js";
import type { RpcMethodEntry } from "../catalog-entry.js";
import { formatOperationAddress } from "../operation.js";
import {
  CHECKED_IN_SOURCES,
  type DescriptionSources,
  isCurated,
  type OperationDescription,
} from "./operation-description.js";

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

/** A runtime method's description: an operation's, with the method's own entry and reach. */
export interface MethodDescription extends OperationDescription {
  /** The runtime method's catalog entry, with its parameters. */
  readonly method: RpcMethodEntry;
  /**
   * What the method's parameters reach: selectors, paths, secrets, commands, callers and the
   * switches that raise its class. Empty for a method with none recorded.
   */
  readonly parameterReach: readonly RpcParameterReach[];
}

/**
 * Describes a runtime method: its class and reason, its catalog entry with its parameters, what
 * its parameters reach, and how the native backend treats it. Kept apart from
 * `describeOperation` so that only a caller that describes methods loads the runtime-method
 * catalog.
 *
 * @param name - The method name, such as `git.diff`, without the `rpc:` prefix.
 * @param sources - The classification table, curated list and, optionally, the runtime-method
 *   catalog to read; the checked-in ones by default.
 * @returns The description, or undefined for a name the runtime-method catalog lacks.
 * @example
 * describeMethod("git.diff")?.parameterReach;
 */
export function describeMethod(
  name: string,
  sources: DescriptionSources = CHECKED_IN_SOURCES,
): MethodDescription | undefined {
  const method = (sources.rpcCatalog ?? getRpcCatalog()).findMethod(name);
  if (method === undefined) {
    return undefined;
  }
  const canonical = formatOperationAddress({ surface: "rpc", name });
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
