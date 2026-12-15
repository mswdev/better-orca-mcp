import { type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/**
 * What the parameters of the runtime's saved view state and sidebar session methods reach, by
 * method, then by parameter.
 */
export const RPC_UI_PARAMETER_REACH: readonly RpcParameterReach[] = [
  selectorReach("sidebarSession.begin", "sessionId", {
    selector: "record",
    detail:
      "a sidebar list session the caller names; a new one resets which sleeping rows the host keeps showing, for every client, and acts as no one",
    source:
      "src/main/runtime/rpc/methods/sidebar-inputs/sidebar-inputs.ts:106-107; src/main/runtime/sidebar-inputs/temporal/sidebar-retention-owner.ts:62-72",
  }),
  valueReach("ui.set", "browserKagiSessionLink", {
    kind: "secret",
    detail:
      "a search-service session link whose token signs the holder in; an empty value deletes the saved one, and ui.get, ui.set, ui.setWorkspaceNotificationMuted and ui.recordFeatureInteraction return it",
    source:
      "src/main/persistence/applying-settings/ui-state-update.ts:63-71; src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts:161-167",
  }),
  valueReach("ui.set", "releaseChannelOverride", {
    kind: "switch",
    raisesTo: "admin",
    detail: "picks the release channel this desktop and its servers update from",
    source: "src/main/updater/releases/remote-server-release-policy.ts:84-94",
  }),
  valueReach("ui.set", "trustedOrcaHooks", {
    kind: "switch",
    raisesTo: "admin",
    detail:
      "approves a project's orca.yaml hooks, repo-wide or by content hash, so worktree creates that cannot ask run them unasked",
    source: "src/main/workspace-hooks/effective-hook-config.ts:100-131",
  }),
];
