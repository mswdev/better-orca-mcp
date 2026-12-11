/**
 * Assembles the generated runtime-method document and its counts. It serializes like the CLI
 * document (`serializeCatalogDocument`): fixed key order, two-space indentation, a final newline,
 * no timestamps and no absolute paths.
 */
import {
  type RpcCatalogDocument,
  RpcCatalogDocumentSchema,
  type RpcMethodEntry,
} from "../../../src/catalog/catalog-entry.js";
import type { PinnedRelease } from "../catalog-document.js";
import { compareCodeUnits } from "../command-entries.js";

/** The dialect Zod's converter writes by default, and so of every parameter schema. */
export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

/** A count for each value, keys sorted. */
function tally(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([left], [right]) => compareCodeUnits(left, right)));
}

/** How many methods have each kind of parameters. */
function countParams(methods: readonly RpcMethodEntry[]): RpcCatalogDocument["counts"]["byParams"] {
  const kinds = methods.map((method) => method.params);
  return {
    none: kinds.filter((params) => params.kind === "none").length,
    schema: kinds.filter((params) => params.kind === "schema" && params.fallbacks.length === 0)
      .length,
    schemaWithFallbacks: kinds.filter(
      (params) => params.kind === "schema" && params.fallbacks.length > 0,
    ).length,
    unconverted: kinds.filter((params) => params.kind === "unconverted").length,
  };
}

/** The document's counts. */
function countMethods(methods: readonly RpcMethodEntry[]): RpcCatalogDocument["counts"] {
  return {
    methods: methods.length,
    streaming: methods.filter((method) => method.streaming).length,
    layoutWrite: methods.filter((method) => method.layoutWrite).length,
    byPermission: tally(methods.map((method) => method.permission)),
    byShare: tally(methods.map((method) => method.share)),
    byOrchestrationAccess: tally(
      methods.map((method) => method.orchestrationAccess?.kind ?? "none"),
    ),
    byParams: countParams(methods),
  };
}

/**
 * Builds the document and checks it against its schema.
 *
 * @param release - The pinned release.
 * @param methods - The entries, sorted by name.
 * @returns The document.
 * @throws Error when the document does not match {@link RpcCatalogDocumentSchema}.
 */
export function buildRpcCatalogDocument(
  release: PinnedRelease,
  methods: readonly RpcMethodEntry[],
): RpcCatalogDocument {
  return RpcCatalogDocumentSchema.parse({
    schemaVersion: 1,
    orca: { version: release.version, tag: release.tag, commit: release.commit },
    jsonSchemaDialect: JSON_SCHEMA_DIALECT,
    counts: countMethods(methods),
    rpc: { methods: [...methods] },
  });
}
