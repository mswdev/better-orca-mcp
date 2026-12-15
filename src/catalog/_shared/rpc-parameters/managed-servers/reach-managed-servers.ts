import { type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/** The Orca source that resolves a managed server's selector and connects to its SSH host. */
const MANAGED_SERVER_CONTEXT =
  "src/shared/rpc-contract/host-management/managed-server-params.ts:5-10; src/main/managed-server/lifecycle/orcad-managed-runtime-context.ts:60-92";

/** What the selector of a method that connects to the managed server's host reaches. */
const MANAGED_SERVER_HOST = {
  selector: "other-machine",
  detail:
    "a managed Orca server, by environment name or id, which the call reaches over its saved SSH target",
  source: MANAGED_SERVER_CONTEXT,
} as const;

/** The managed server methods that connect to the server's host. */
const HOST_REACHING_METHODS = [
  "managedServer.cancelStop",
  "managedServer.recover",
  "managedServer.rollback",
  "managedServer.status",
  "managedServer.stop",
  "managedServer.update",
] as const;

/** What the parameters of the managed server methods reach, by method, then by parameter. */
export const RPC_MANAGED_SERVER_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...HOST_REACHING_METHODS.map((method) => selectorReach(method, "selector", MANAGED_SERVER_HOST)),
  selectorReach("managedServer.forget", "selector", {
    selector: "record",
    detail:
      "a managed Orca server's saved entry on this host, by name or id; forgetting it does not contact the server",
    source:
      "src/main/managed-server/lifecycle/orcad-runtime-decommission.ts:78-129; src/main/ipc/wsl/wsl-host-forget.ts:9-34",
  }),
  valueReach("managedServer.recover", "acceptChangedState", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "restores the snapshot over state the interrupted build changed, discarding those changes",
    source:
      "src/main/managed-server/activation/orcad-incumbent-recovery.ts:31-33; src/main/managed-server/activation/orcad-incumbent-recovery.ts:148-155",
  }),
  valueReach("managedServer.update", "pastLiveTerminals.uncounted", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "a phone's Update anyway past a terminal count the server could not take; Orca treats it as `force` with `endInProcessTerminals`, so the restart ends the terminals the server runs inside its own process",
    source:
      "src/shared/rpc-contract/host-management/managed-server-params.ts:26-41; src/main/managed-server/lifecycle/orcad-managed-update-decision.ts:69-83; src/main/managed-server/activation/orcad-update-plan.ts:115-135",
  }),
  valueReach("managedServer.update", "endInProcessTerminals", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "with `force`, restarts the server when it cannot count the terminals it runs inside its own process, which the restart ends",
    source:
      "src/shared/rpc-contract/host-management/managed-server-params.ts:26-41; src/main/managed-server/lifecycle/orcad-managed-update-decision.ts:70-83; src/main/managed-server/activation/orcad-update-plan.ts:115-135",
  }),
];
