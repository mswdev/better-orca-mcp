import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Where the scan reconciles the addresses terminal output advertised. */
const ADVERTISED_URL_EVICTION = [
  "src/main/ports/local-workspace-port-scanner.ts:83-86",
  "src/main/ports/advertised-url-reconciliation.ts:43-77",
];

/** Where a stop scans again and signals only a workspace's own process on this host. */
const OWNED_STOP = "src/main/ports/workspace-port-ownership.ts:107-146";

/** Classification of workspace ports (`workspacePorts`) and the paired desktop's network streams (`network`): listing and stopping the processes that listen for Orca's workspaces, probing a local page, and forwarding connections through this host. */
export const RPC_WORKSPACE_PORT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:network.browserTunnel", "admin", {
    reason:
      "Orca requires host administration and answers only a paired desktop on its authenticated binary socket that holds this runtime's browser host lease. Subscribing opens a tunnel that carries a browser's connections out through this host, or through the saved SSH target or WSL distro `executionHost` names; Orca blocks only link-local addresses such as cloud metadata and its own listeners, so the caller reaches the internet, the local network and the host's own services from there. `authorityRuntimeId` and a native or WSL `executionHost.runtimeId` must equal this runtime's own id.",
    source: rpcSource(
      "browser/browser-network-tunnel.ts:28-140",
      "src/shared/browser/client-hosting/browser-network-execution-host.ts:6-38",
      "src/main/browser/network/execution-routes/browser-network-execution-route-dispatch.ts:5-29",
      "src/main/browser/network/execution-routes/browser-network-execution-route.ts:26-35",
      "src/main/browser/network/tunnels/browser-network-tunnel-destination-policy.ts:1-45",
    ),
  }),
  entry("rpc:network.portForward", "admin", {
    reason:
      "Orca requires host administration and answers only a paired desktop on its authenticated binary socket; phones and local command-line callers are refused. Subscribing opens a stream that forwards connections to any port on this host's loopback, except Orca's own listeners, so the caller talks to every local service there with whatever that service allows.",
    source: rpcSource(
      "workspace-ports/network-port-forward.ts:24-153",
      "src/shared/workspace/ports/port-forward-loopback-host.ts:7-17",
      "src/main/browser/network/tunnels/browser-network-tunnel-destination-policy.ts:1-24",
    ),
  }),
  entry("rpc:workspacePorts.kill", "destructive", {
    reason:
      "Sends a stop signal to the process with id `pid` listening on `port`, ending it. Orca scans again first and refuses unless that process belongs to one of its workspaces that runs on this host (or to `repoId`'s), and never signals itself; what the process held in memory is lost.",
    source: rpcSource(
      "workspace-ports/workspace-ports.ts:19-30",
      "src/main/runtime/workspaces/ports/runtime-workspace-port-operations.ts:27-29,52-70",
      OWNED_STOP,
    ),
  }),
  entry("rpc:workspacePorts.killHost", "destructive", {
    reason:
      "Ends a workspace's listening process as workspacePorts.kill does, on the host where the workspace `worktree` names runs, which Orca resolves itself. It refuses when `executionHostId` differs from that host, and refuses a direct SSH host.",
    source: rpcSource(
      "workspace-ports/workspace-ports.ts:45-57",
      "src/main/runtime/workspaces/ports/runtime-workspace-port-operations.ts:37-42",
      "src/main/ports/workspace-port-execution-host.ts:47-68",
      OWNED_STOP,
    ),
  }),
  entry("rpc:workspacePorts.probePage", "exec", {
    reason:
      "Fetches `/` from the port the caller names on this host's loopback, as http or https without checking the certificate, following redirects only on the same origin, and returns the page's title and icon. Orca refuses a `host` that is not a loopback name, but any local listener answers, not only a workspace's, so the caller chooses the address fetched.",
    source: rpcSource(
      "workspace-ports/workspace-ports.ts:31-37",
      "src/main/ports/workspace-port-page-probe.ts:27-146",
    ),
  }),
  entry("rpc:workspacePorts.scan", "write", {
    reason:
      "Lists the ports listening on this host that belong to Orca's workspaces, or to `repoId`'s, with their processes. It is not a read: a scan that finds a workspace's port no longer listening evicts the address the port's terminal output advertised, which every client of the host is shown, and only new terminal output brings it back.",
    source: rpcSource(
      "workspace-ports/workspace-ports.ts:12-18",
      "src/main/runtime/workspaces/ports/runtime-workspace-port-operations.ts:23-25,52-70",
      ...ADVERTISED_URL_EVICTION,
    ),
  }),
  entry("rpc:workspacePorts.scanHost", "write", {
    reason:
      "Lists the ports listening where the workspace `worktree` names runs, a host Orca resolves itself; a direct SSH host answers that it cannot scan. It is not a read, for the reason workspacePorts.scan is not: a scan evicts the advertised address of a port no longer listening, for every client.",
    source: rpcSource(
      "workspace-ports/workspace-ports.ts:38-44",
      "src/main/runtime/workspaces/ports/runtime-workspace-port-operations.ts:30-35",
      "src/main/ports/workspace-port-execution-host.ts:32-46",
      ...ADVERTISED_URL_EVICTION,
    ),
  }),
];
