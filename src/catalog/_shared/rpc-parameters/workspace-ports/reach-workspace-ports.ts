import { type RpcParameterReach, selectorReach } from "../reach-row.js";

/** Where Orca resolves the network tunnel's execution host. */
const TUNNEL_ROUTE =
  "src/main/browser/network/execution-routes/browser-network-execution-route-dispatch.ts:5-29";

/** What the parameters of the runtime's workspace port and network stream methods reach. */
export const RPC_WORKSPACE_PORT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  selectorReach("network.browserTunnel", "executionHost.distro", {
    selector: "other-machine",
    detail: "a WSL distro on this host that the browser's connections go out through",
    source: `${TUNNEL_ROUTE}; src/shared/browser/client-hosting/browser-network-execution-host.ts:23-30`,
  }),
  selectorReach("network.browserTunnel", "executionHost.targetId", {
    selector: "other-machine",
    detail: "a saved SSH target the browser's connections go out through",
    source: `${TUNNEL_ROUTE}; src/shared/browser/client-hosting/browser-network-execution-host.ts:14-21`,
  }),
];
