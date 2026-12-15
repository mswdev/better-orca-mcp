import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the host's saved view state (`ui`): the layout, filters and preferences every client of the host shares. */
export const RPC_UI_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:ui.get", "admin", {
    reason:
      "Returns the host's whole saved view state, without only the fields each pairing keeps for itself; it changes nothing. That state holds `browserKagiSessionLink`, a search-service session link whose token signs the holder in, and the approvals of repository hooks.",
    source: rpcSource(
      "client-state/client-ui.ts:213",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:25-35",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:213-219",
      "src/main/runtime/client/runtime-client-state.ts:221-226",
      "src/shared/remote-runtime/pairing/pairing-local-ui-fields.ts:3-62",
      "src/shared/orca-profiles/persisted-ui-state-types.ts:270-271",
      "src/renderer/src/components/settings/browser/KagiSessionLinkForm.tsx:62,95",
      "src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts:161-167",
    ),
  }),
  entry("rpc:ui.getJiraQuickFilters", "read", {
    reason: "Returns the Jira quick filters saved in the host's view state; it changes nothing.",
    source: rpcSource(
      "client-state/client-ui.ts:54",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:54-60",
      "src/main/runtime/client/runtime-client-state.ts:221-226",
    ),
  }),
  entry("rpc:ui.getJiraSavedFilters", "read", {
    reason:
      "Returns the Jira filters saved in the host's view state and which one is selected; it changes nothing.",
    source: rpcSource(
      "client-state/client-ui.ts:73",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:73-79",
      "src/main/runtime/client/runtime-client-state.ts:221-226",
    ),
  }),
  entry("rpc:ui.mutateJiraSavedFilters", "destructive", {
    reason:
      'Saves, deletes or selects one of the Jira filters saved in the host\'s view state, which every client of the host shares. `kind: "delete"` removes a saved filter with no undo.',
    source: rpcSource(
      "client-state/client-ui.ts:81",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:81-91",
      "src/shared/rpc-contract/jira/jira-saved-filter-params.ts:11-28",
    ),
  }),
  entry("rpc:ui.recordFeatureInteraction", "admin", {
    reason:
      "Records in the host's saved view state that a known feature was used, which hides that feature's prompts on every client. It returns the host's whole saved view state, which holds `browserKagiSessionLink`, a search-service session link whose token signs the holder in, and the approvals of repository hooks.",
    source: rpcSource(
      "client-state/client-ui.ts:262",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:262-269",
      "src/main/runtime/client/runtime-client-state.ts:279-284",
      "src/shared/orca-profiles/persisted-ui-state-types.ts:270-271",
      "src/renderer/src/components/settings/browser/KagiSessionLinkForm.tsx:62,95",
      "src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts:161-167",
    ),
  }),
  entry("rpc:ui.set", "destructive", {
    reason:
      "Saves fields of the host's view state, which every client of the host shares. Besides layout, filters and dismissed notices, `trustedOrcaHooks` approves a project's orca.yaml hooks, so worktree creates that cannot ask run them unasked; `releaseChannelOverride` picks the release channel this desktop and its servers update from; `browserKagiSessionLink` saves a search-service session link whose token signs the holder in, and an empty value deletes the saved one, which only a person can enter again. It returns the whole saved view state, that link included. Fields each pairing keeps for itself are dropped, and only the host's own phone can set its other-devices filter.",
    source: rpcSource(
      "client-state/client-ui.ts:220",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:220-240",
      "src/main/runtime/client/runtime-client-state.ts:232-238",
      "src/shared/rpc-contract/client-ui/client-ui-params.ts:123-300",
      "src/main/workspace-hooks/effective-hook-config.ts:100-131",
      "src/main/updater/lifecycle/main-window-updater.ts:92-95",
      "src/main/updater/releases/remote-server-release-policy.ts:84-94",
      "src/main/persistence/applying-settings/ui-state-update.ts:63-71",
    ),
  }),
  entry("rpc:ui.setCollapsed", "write", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Collapses or expands one sidebar group in the host's saved view state, which every client shares.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:142",
      "src/main/runtime/rpc/methods/sidebar-inputs/sidebar-inputs.ts:142-149",
      "src/main/runtime/client/settings/workspace-view-collapse-writes.ts:42-61",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
    ),
  }),
  entry("rpc:ui.setJiraQuickFilters", "write", {
    reason:
      "Replaces the Jira quick filters saved in the host's view state, which every client of the host shares.",
    source: rpcSource(
      "client-state/client-ui.ts:62",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:62-71",
    ),
  }),
  entry("rpc:ui.setWorkspaceNotificationMuted", "admin", {
    reason:
      "Mutes or unmutes notifications for one workspace in the host's saved view state, for every client of the host. It returns the host's whole saved view state, which holds `browserKagiSessionLink`, a search-service session link whose token signs the holder in, and the approvals of repository hooks.",
    source: rpcSource(
      "client-state/client-ui.ts:242",
      "src/main/runtime/rpc/methods/client-state/client-ui.ts:242-260",
      "src/shared/orca-profiles/persisted-ui-state-types.ts:270-271",
      "src/renderer/src/components/settings/browser/KagiSessionLinkForm.tsx:62,95",
      "src/main/persistence/loading-store/profile-loading/loaded-state-parsing.ts:161-167",
    ),
  }),
];
