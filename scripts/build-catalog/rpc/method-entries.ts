/**
 * Builds one catalog entry per runtime method from Orca's registry: its name, whether it streams,
 * the permission, share and access markers exactly as Orca declares them, and its parameters.
 */
import {
  type OrchestrationAccess,
  OrchestrationAccessSchema,
  RPC_METHOD_PERMISSIONS,
  RPC_METHOD_SHARES,
  type RpcMethodEntry,
} from "../../../src/catalog/catalog-entry.js";
import { compareCodeUnits } from "../command-entries.js";
import { convertParameters } from "./parameter-schema.js";
import type { OrcaOrchestrationAccess, OrcaRpcMethod, OrcaRpcRegistry } from "./rpc-registry.js";

/** The permission, checked against the list this catalog knows. */
function permissionOf(method: OrcaRpcMethod): RpcMethodEntry["permission"] {
  const permission = RPC_METHOD_PERMISSIONS.find((known) => known === method.permission);
  if (permission === undefined) {
    throw new Error(`Orca's method ${method.name} declares an unknown permission.`);
  }
  return permission;
}

/** The share decision: `not-shared`, or the kind of check a shared call passes. */
function shareOf(method: OrcaRpcMethod): RpcMethodEntry["share"] {
  const declared = typeof method.share === "string" ? method.share : method.share.kind;
  const share = RPC_METHOD_SHARES.find((known) => known === declared);
  if (share === undefined) {
    throw new Error(`Orca's method ${method.name} declares an unknown share.`);
  }
  return share;
}

/** The access declaration, keeping every field Orca declares except the rule's code. */
function accessOf(access: OrcaOrchestrationAccess | undefined): OrchestrationAccess | null {
  if (access === undefined) {
    return null;
  }
  const targets = Object.entries(access.targets).sort(([left], [right]) =>
    compareCodeUnits(left, right),
  );
  return OrchestrationAccessSchema.parse({
    kind: access.kind,
    ...(access.caller === undefined ? {} : { caller: access.caller }),
    ...(access.callerPane === undefined ? {} : { callerPane: access.callerPane }),
    ...(access.server === undefined ? {} : { server: access.server }),
    targets: Object.fromEntries(targets),
    collection: access.collection === true,
    rule: access.rule !== undefined,
  });
}

/** One method's entry. */
function toEntry(method: OrcaRpcMethod, registry: OrcaRpcRegistry): RpcMethodEntry {
  return {
    surface: "rpc",
    name: method.name,
    streaming: method.stream === true,
    permission: permissionOf(method),
    share: shareOf(method),
    orchestrationAccess: accessOf(method.orchestrationAccess),
    layoutWrite: method.answersLayoutWrite === true,
    params: convertParameters(method.params, registry.toJsonSchema),
  };
}

/**
 * Builds the entries, sorted by name.
 *
 * @param registry - Orca's loaded registry.
 * @returns One entry per method.
 * @throws Error when two methods share a name or a method declares a permission or share this
 *   catalog does not know (a newer Orca: the catalog's schema needs the new value first).
 */
export function buildMethodEntries(registry: OrcaRpcRegistry): RpcMethodEntry[] {
  const names = registry.methods.map((method) => method.name);
  if (new Set(names).size !== names.length) {
    throw new Error("Orca's registry lists a method name twice.");
  }
  return registry.methods
    .map((method) => toEntry(method, registry))
    .sort((left, right) => compareCodeUnits(left.name, right.name));
}
