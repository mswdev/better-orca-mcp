/**
 * `orca://catalog/rpc`: every Orca runtime method this server knows, with its class and the reason
 * for it. It is read through the same listing as `orca_search` with `surface: "rpc"`
 * (`findCommands`), without a query, so the resource and the tool never disagree. It reaches no
 * Orca: the catalog is built into the server.
 */
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { findCommands, toCommandListing } from "../../catalog/search/command-search.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";

/** The resource's URI. */
export const ORCA_RPC_CATALOG_RESOURCE_URI = "orca://catalog/rpc";

const DESCRIPTION = [
  "Every Orca runtime method (rpc:) this server knows at the Orca release it was built for, in name order, with each one's class and the reason for it",
  "(read, message, write, exec, destructive, admin or self; null when unclassified, which only the full tier runs).",
  "Runtime methods reach what no CLI command does; prefer a cli: command when one fits. orca_describe gives a method's parameters.",
  "omittedCount counts methods left out to stay within the server's output limit; orca_search with surface rpc pages through all of them.",
].join(" ");

/** `orca://catalog/rpc`. */
export const ORCA_RPC_CATALOG_RESOURCE = defineResource({
  name: "orca-catalog-rpc",
  uri: ORCA_RPC_CATALOG_RESOURCE_URI,
  title: "Orca runtime method catalog",
  description: DESCRIPTION,
  read: readMethods,
});

/** Lists the catalog's runtime methods, as many as fit. */
async function readMethods({ dependencies }: ResourceRead): Promise<Record<string, unknown>> {
  const items = findCommands(undefined, { includeMethods: true })
    .filter((result) => result.surface === "rpc")
    .map(toCommandListing);
  // Both catalogs are generated from the one pinned release.
  const orcaRelease = getCliCatalog().document.orca.version;
  return fitItems({
    items,
    limitBytes: dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (methods, omittedCount) => ({
      orcaRelease,
      methods,
      ...(omittedCount === 0 ? {} : { omittedCount }),
    }),
  });
}
