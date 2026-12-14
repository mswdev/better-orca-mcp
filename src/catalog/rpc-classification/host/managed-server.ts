import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the managed server methods (`managedServer`): an Orca server this desktop installed and runs on a saved SSH target, its status, updates, rollbacks, recovery, stop and removal. */
export const RPC_MANAGED_SERVER_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:managedServer.cancelStop", "admin", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Withdraws a stop still pending on a server this host manages, over its saved SSH target; a server already stopped stays stopped.",
    source: rpcSource(
      "host-management/managed-server.ts:78",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:77-83",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:108",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:214-279",
    ),
  }),
  entry("rpc:managedServer.forget", "destructive", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Removes a managed server's saved pairing, a stored credential, and its local state from this host without stopping the server; a later connect may link it again. For a WSL host's server it disconnects and releases Orca's hold on the distro, which then stops once nothing started in it runs; it does not contact the server. It refuses the server that is the default host for new projects.",
    source: rpcSource(
      "host-management/managed-server.ts:86",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:84-91",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:109-119",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:78-86",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:107-129",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:194-212",
      "src/main/ipc/wsl/wsl-host-forget.ts:1-34",
      "src/main/wsl/host-lifecycle/wsl-host-service.ts:141-168",
      "src/main/wsl/host-lifecycle/wsl-host-removal.ts:30-70",
    ),
  }),
  entry("rpc:managedServer.recover", "destructive", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Finishes or undoes an update or rollback that was interrupted on a server this host manages. With `acceptChangedState` it restores the snapshot over state the interrupted build changed, discarding those changes.",
    source: rpcSource(
      "host-management/managed-server.ts:63",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:62-69",
      "src/shared/rpc-contract/host-management/managed-server-params.ts:19-24",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:90-100",
      "src/main/managed-server/lifecycle/orcad-managed-recovery.ts:10-40",
      "src/main/managed-server/activation/orcad-incumbent-recovery.ts:31-33",
      "src/main/managed-server/activation/orcad-incumbent-recovery.ts:148-155",
    ),
  }),
  entry("rpc:managedServer.rollback", "destructive", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Rolls a server this host manages back to its previous version. Only an idle server can roll back. Orca restores the snapshot taken before the last update, which discards whatever the server saved since then, and reports what it discarded.",
    source: rpcSource(
      "host-management/managed-server.ts:56",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:55-61",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:82-89",
      "src/main/managed-server/lifecycle/orcad-managed-rollback.ts:30-101",
      "src/main/managed-server/install/orcad-remote-rollback.ts:1-45",
    ),
  }),
  entry("rpc:managedServer.status", "admin", {
    reason:
      "Only a desktop app registers it; a headless server answers that it has none. Reports a server this host manages on a saved SSH target: its versions, any interrupted update, its migration and deferred update, and a count of its terminals. Reaching the server connects to the saved SSH target with this host's own keys. The count also builds the tunnel to the server, and when the server refuses this desktop's pairing, Orca pairs again and saves the new pairing. `skipTerminalCensus` skips the count and the tunnel, not the SSH connection.",
    source: rpcSource(
      "host-management/managed-server.ts:24",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:23-30",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:61-62",
      "src/main/managed-server/lifecycle/orcad-runtime-status.ts:17-65",
      "src/main/managed-server/lifecycle/orcad-managed-runtime-context.ts:76-91",
      "src/main/managed-server/lifecycle/orcad-terminal-census-client.ts:31-61",
      "src/main/managed-server/lifecycle/orcad-managed-tunnel.ts:63-77",
      "src/main/managed-server/lifecycle/orcad-managed-tunnel-pairing-recovery.ts:15-46",
    ),
  }),
  entry("rpc:managedServer.stop", "destructive", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Stops a server this host manages on its SSH host; it refuses while the server runs terminals or chats, or when it is the default host for new projects. It then removes the server's saved pairing from this host, a stored credential, closes its tunnel, releases the SSH connection and clears its migration journals.",
    source: rpcSource(
      "host-management/managed-server.ts:71",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:70-76",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:101-107",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:47-75",
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:131-212",
      "src/main/managed-server/install/orcad-remote-decommission.ts:36-61",
    ),
  }),
  entry("rpc:managedServer.update", "destructive", {
    reason:
      "Orca requires host administration, and only a desktop app registers these actions; a headless server answers that it has none. Installs this desktop's bundled server build on the server's host over SSH and restarts the server onto it; it defers while terminals run. `force` restarts over live terminals the new build can still reach, never over a terminal the server runs inside its own process. With `endInProcessTerminals` as well, it restarts when the server cannot count those terminals, and the restart ends them. A phone may use neither. A phone sends `pastLiveTerminals` instead: it updates past the terminals the server had on its current version and keeps the version checks, and with `uncounted` it restarts past a count the server could not take, as `force` with `endInProcessTerminals` does, ending those terminals.",
    source: rpcSource(
      "host-management/managed-server.ts:32",
      "src/main/runtime/rpc/methods/host-management/managed-server.ts:31-54",
      "src/shared/rpc-contract/host-management/managed-server-params.ts:26-41",
      "src/main/ipc/runtime-environments/managed-orcad/managed-orcad-actions.ts:63-81",
      "src/main/managed-server/lifecycle/orcad-runtime-maintenance.ts:47-75",
      "src/main/managed-server/lifecycle/orcad-managed-update-decision.ts:70-83",
      "src/main/managed-server/activation/orcad-update-plan.ts:64-135",
    ),
  }),
];
