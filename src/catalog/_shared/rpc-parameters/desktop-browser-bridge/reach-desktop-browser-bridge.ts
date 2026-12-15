import { pathReach, type RpcParameterReach } from "../reach-row.js";

/** What the parameters of the runtime's desktop browser bridge methods reach. */
export const RPC_DESKTOP_BROWSER_BRIDGE_PARAMETER_REACH: readonly RpcParameterReach[] = [
  pathReach("desktopBrowserBridge.fileRead", "path", {
    access: "read",
    scope: "recorded",
    detail:
      "a file an upload command forwarded to the caller's attachment named, while that command waits",
    source: "src/main/runtime/desktop-browser-bridge/desktop-browser-bridge-registry.ts:191-198",
  }),
];
