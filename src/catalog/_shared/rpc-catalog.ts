/**
 * The runtime RPC methods Orca registers at the pinned release, from the generated catalog. This is
 * the only module that reads the generated runtime-method file.
 *
 * It lives in `_shared/` because the catalog's own directory is at its file cap; `describe/` and
 * `search/` read it from here, as siblings may.
 */
import {
  type RpcCatalogDocument,
  RpcCatalogDocumentSchema,
  type RpcMethodEntry,
} from "../catalog-entry.js";
// The generated catalog, inlined by the bundler like `orca-pin.json`: no file is read at run time.
import GENERATED_DOCUMENT from "../generated/orca-rpc-catalog.json" with { type: "json" };
import type { OperationAddress } from "../operation.js";

/** The runtime methods at the pinned release. */
export interface RpcCatalog {
  /** The whole document, as generated. */
  readonly document: RpcCatalogDocument;
  /** Every method, sorted by name. */
  readonly methods: readonly RpcMethodEntry[];
  /** Every method name, sorted. */
  readonly names: readonly string[];
  /**
   * Finds a method by name.
   *
   * @param name - The method name, for example `git.diff`.
   * @returns The method, or `undefined`.
   */
  findMethod(name: string): RpcMethodEntry | undefined;
}

/**
 * Builds a catalog from a document, checking it against its schema.
 *
 * @param document - A generated runtime-method document; the checked-in one by default.
 * @returns The catalog.
 * @throws Error when the document breaks the schema or two methods share a name.
 */
export function createRpcCatalog(document: unknown = GENERATED_DOCUMENT): RpcCatalog {
  const parsed = RpcCatalogDocumentSchema.parse(document);
  const byName = new Map<string, RpcMethodEntry>();
  for (const method of parsed.rpc.methods) {
    if (byName.has(method.name)) {
      throw new Error(`Two catalog methods are named ${method.name}`);
    }
    byName.set(method.name, method);
  }
  return {
    document: parsed,
    methods: parsed.rpc.methods,
    names: [...byName.keys()].sort(),
    findMethod: (name) => byName.get(name),
  };
}

/** The catalog over the checked-in document, built on first use. */
let checkedInCatalog: RpcCatalog | undefined;

/**
 * The catalog the server uses: the checked-in document.
 *
 * @returns The shared catalog.
 */
export function getRpcCatalog(): RpcCatalog {
  checkedInCatalog ??= createRpcCatalog();
  return checkedInCatalog;
}

/**
 * Finds the catalog method an operation names. Only `rpc:` operations have one.
 *
 * @param address - The operation.
 * @param catalog - The catalog to read; the checked-in one by default.
 * @returns The method, or `undefined`.
 */
export function findRpcMethod(
  address: OperationAddress,
  catalog: RpcCatalog = getRpcCatalog(),
): RpcMethodEntry | undefined {
  return address.surface === "rpc" ? catalog.findMethod(address.name) : undefined;
}
