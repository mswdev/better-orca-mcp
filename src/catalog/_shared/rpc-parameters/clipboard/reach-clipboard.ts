import { pathReach, type RpcParameterReach } from "../reach-row.js";

/** What the parameters of the runtime's clipboard methods reach. */
export const RPC_CLIPBOARD_PARAMETER_REACH: readonly RpcParameterReach[] = [
  pathReach("clipboard.startImageUpload", "fileName", {
    access: "write",
    scope: "paste-name",
    detail: "the name the finished upload is saved under",
    source: "src/main/window/clipboard/clipboard-image-temp-file.ts:53-63",
  }),
];
