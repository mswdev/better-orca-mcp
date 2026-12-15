import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const BUNDLE_METHODS = "mobile-delivery/mobile-web-bundle.ts";

/** Says what every window read is limited to. */
const MANIFEST_ONLY =
  "`path` must equal a file the bundle's manifest lists, which Orca never joins or normalizes, and the file must still match its hash; reads share a small per-connection budget.";

/** Classification of the phone web app (`mobileWeb`): the web app this Orca install ships, which a phone downloads from its paired desktop. */
export const RPC_MOBILE_WEB_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:mobileWeb.bundle.brotliRange", "read", {
    reason: `Returns a window of the brotli-compressed copy of a file in the phone web app this install ships. ${MANIFEST_ONLY}`,
    source: rpcSource(`${BUNDLE_METHODS}:111-209,245-253`),
  }),
  entry("rpc:mobileWeb.bundle.chunk", "read", {
    reason: `Returns a window of a file in the phone web app this install ships. ${MANIFEST_ONLY}`,
    source: rpcSource(`${BUNDLE_METHODS}:111-209,224-231`),
  }),
  entry("rpc:mobileWeb.bundle.localeCatalog", "read", {
    reason:
      "Returns the phone web app's text in one of the languages its manifest lists, from the file this install ships, checked against its hash.",
    source: rpcSource(`${BUNDLE_METHODS}:66-99,254-260`),
  }),
  entry("rpc:mobileWeb.bundle.manifest", "read", {
    reason:
      "Returns the manifest of the phone web app this install ships: its build id and the files it lists, with their sizes and hashes.",
    source: rpcSource(`${BUNDLE_METHODS}:212-223`),
  }),
  entry("rpc:mobileWeb.bundle.range", "read", {
    reason: `Returns a window of a file in the phone web app this install ships, compressed when that helps. ${MANIFEST_ONLY}`,
    source: rpcSource(`${BUNDLE_METHODS}:111-209,232-244`),
  }),
];
