import { pathReach, type RpcParameterReach } from "../reach-row.js";

/** Where a bundle read finds the file it names: only a member of the manifest. */
const MANIFEST_MEMBER = "src/main/runtime/rpc/methods/mobile-delivery/mobile-web-bundle.ts:111-118";

/** What the parameters of the runtime's phone delivery methods reach. */
export const RPC_MOBILE_PARAMETER_REACH: readonly RpcParameterReach[] = [
  "mobileWeb.bundle.brotliRange",
  "mobileWeb.bundle.chunk",
  "mobileWeb.bundle.range",
].map((method) =>
  pathReach(method, "path", {
    access: "read",
    scope: "recorded",
    detail: "a file of the phone web app this install ships, as its manifest lists it",
    source: MANIFEST_MEMBER,
  }),
);
