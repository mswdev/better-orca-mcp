import { type RpcParameterReach, selectorReach } from "../reach-row.js";

/** What the parameters of the runtime's link preview method reach. */
export const RPC_LINK_PREVIEW_PARAMETER_REACH: readonly RpcParameterReach[] = [
  selectorReach("linkPreview.get", "url", {
    selector: "third-party",
    detail:
      "a public web page the host fetches without cookies; internal names and addresses are refused",
    source:
      "src/main/link-preview/link-preview-page-fetch.ts:32-75; src/main/link-preview/link-preview-address-guard.ts:1-60",
  }),
];
