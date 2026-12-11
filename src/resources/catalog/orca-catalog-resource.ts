/**
 * `orca://catalog/cli`: every Orca CLI command this server knows, with its summary and class. It
 * is read through the same listing as `orca_search` (`findCommands`), without a query, so the
 * resource and the tool never disagree. It reaches no Orca: the catalog is built into the server.
 */
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { findCommands, toCommandListing } from "../../catalog/search/command-search.js";
import { defineResource, type ResourceRead } from "../_shared/define-resource.js";
import { fitItems } from "../_shared/fit-items.js";

/** The resource's URI. */
export const ORCA_CATALOG_RESOURCE_URI = "orca://catalog/cli";

const DESCRIPTION = [
  "Every Orca CLI command this server knows at the Orca release it was built for, in name order, with each one's summary and class",
  "(read, message, write, exec, destructive, admin or self; null when unclassified, which only the full tier runs).",
  "Commands Orca hides from its own help, and those this server always refuses, are left out, as orca_search leaves them out by default.",
  "omittedCount counts commands left out to stay within the server's output limit; orca_search pages through all of them.",
].join(" ");

/** `orca://catalog/cli`. */
export const ORCA_CATALOG_RESOURCE = defineResource({
  name: "orca-catalog-cli",
  uri: ORCA_CATALOG_RESOURCE_URI,
  title: "Orca CLI catalog",
  description: DESCRIPTION,
  read: readCatalog,
});

/** Lists the catalog's ordinary commands, as many as fit. */
async function readCatalog({ dependencies }: ResourceRead): Promise<Record<string, unknown>> {
  const items = findCommands(undefined).map(toCommandListing);
  const orcaRelease = getCliCatalog().document.orca.version;
  return fitItems({
    items,
    limitBytes: dependencies.env.ORCA_MCP_OUTPUT_LIMIT_BYTES,
    render: (commands, omittedCount) => ({
      orcaRelease,
      commands,
      ...(omittedCount === 0 ? {} : { omittedCount }),
    }),
  });
}
