import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of link previews (`linkPreview`): a web page's title, description and images, fetched for a chat's link card. */
export const RPC_LINK_PREVIEW_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:linkPreview.get", "exec", {
    reason:
      "Fetches the web page at the caller's `url` from this host, with up to four redirects, then its preview image and icon, and returns the page's title, description and images, cached for ten minutes. Orca sends no cookies and refuses an internal name or any address that is not public, at every hop, so the caller reaches the public internet from this host's network: a fetch from an address the caller chooses is exec.",
    source: rpcSource(
      "link-preview/link-preview.ts:5-13",
      "src/main/link-preview/link-preview.ts",
      "src/main/link-preview/link-preview-page-fetch.ts:32-75",
      "src/main/link-preview/link-preview-address-guard.ts:1-60",
    ),
  }),
];
