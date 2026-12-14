/**
 * `orca://catalog/rpc`: every Orca runtime method this server knows, by name, grouped by class.
 * It is read through the same listing as `orca_search` with `surface: "rpc"` (`findCommands`),
 * without a query, so the resource and the tool never disagree; the summaries and the reasons for
 * each class are left to the tool, so that every name fits the default output limit. It reaches no
 * Orca: the catalog is built into the server.
 */
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { OPERATION_CLASSES } from "../../catalog/operation.js";
import { findCommands, toCommandListing } from "../../catalog/search/command-search.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";

/** The prefix of a runtime method's operation address. */
const RPC_PREFIX = "rpc:";

/** The resource's URI. */
export const ORCA_RPC_CATALOG_RESOURCE_URI = "orca://catalog/rpc";

const DESCRIPTION = [
  "Every Orca runtime method (rpc:) this server knows at the Orca release it was built for, by name (the operation is rpc:<name>),",
  "grouped by class: read, message, write, exec, destructive, admin, self, and unclassified, which only the full tier runs.",
  "Runtime methods reach what no CLI command does; prefer a cli: command when one fits.",
  "orca_search with surface rpc gives each method's summary and the reason for its class; orca_describe gives one method's parameters and what this server refuses or sets.",
  "omittedCount counts methods left out to stay within a smaller output limit.",
].join(" ");

/** The group of a method with no class. */
const UNCLASSIFIED = "unclassified";

/** The groups in the order they are listed: the classes from least to most power, then none. */
const GROUP_ORDER: readonly string[] = [...OPERATION_CLASSES, UNCLASSIFIED];

/** Where to find what this listing leaves out. */
const SEE_ALSO =
  "orca_search (surface rpc) for summaries and the reason for each class; orca_describe for one method's parameters";

/** One method of the listing: its name without `rpc:`, and its group. */
interface ListedMethod {
  readonly name: string;
  readonly group: string;
}

/** `orca://catalog/rpc`. */
export const ORCA_RPC_CATALOG_RESOURCE = defineResource({
  name: "orca-catalog-rpc",
  uri: ORCA_RPC_CATALOG_RESOURCE_URI,
  title: "Orca runtime method catalog",
  description: DESCRIPTION,
  read: readMethods,
});

/** Lists the catalog's runtime method names by class, as many as fit. */
async function readMethods({ dependencies }: ResourceRead): Promise<Record<string, unknown>> {
  const items = findCommands(undefined, { includeMethods: true })
    .filter((result) => result.surface === "rpc")
    .map(toCommandListing)
    .map((listing) => ({
      name: listing.operation.slice(RPC_PREFIX.length),
      group: listing.operationClass ?? UNCLASSIFIED,
    }))
    .sort((left, right) => GROUP_ORDER.indexOf(left.group) - GROUP_ORDER.indexOf(right.group));
  // Both catalogs are generated from the one pinned release.
  const orcaRelease = getCliCatalog().document.orca.version;
  return fitItems({
    items,
    limitBytes: dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (methods, omittedCount) => ({
      orcaRelease,
      methodsByClass: groupByClass(methods),
      seeAlso: SEE_ALSO,
      ...(omittedCount === 0 ? {} : { omittedCount }),
    }),
  });
}

/** The listed names under each group that has any, in group order and name order. */
function groupByClass(methods: readonly ListedMethod[]): Record<string, string[]> {
  const groups: Record<string, string[]> = {};
  for (const method of methods) {
    groups[method.group] ??= [];
    groups[method.group]?.push(method.name);
  }
  return groups;
}
