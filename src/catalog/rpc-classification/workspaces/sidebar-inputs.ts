import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the host's sidebar inputs (`sidebarInputs`, `sidebarSession`): the facts, rows and feed a window's sidebar is built from, and the views and sessions a window reports back. */
export const RPC_SIDEBAR_INPUT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:sidebarInputs.activityFacts", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the host's in-memory snapshot of each workspace's terminal and agent activity; it changes nothing.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:15",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/workspace-facts/orca-runtime-workspace-activity-facts.ts:25-27",
    ),
  }),
  entry("rpc:sidebarInputs.desktopFacts", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the host's sidebar facts: projects, view settings, saved SSH targets with their connection state, WSL distro states and the host's installation id. Reading the id creates the id file only if it is missing; Orca publishes it at startup. It stays `read`: that file is housekeeping Orca does on its own, holding no value the caller sends.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:23",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/sidebar-inputs-desktop-facts.ts:14-25",
      "src/main/runtime/hosts/platform-probe/host-descriptor.ts:164-179",
    ),
  }),
  entry("rpc:sidebarInputs.pairedServerRows", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the workspace rows the host's paired servers reported. It reads the saved list of paired servers first, and for a server newly in contact it starts fetching that server's rows, as the host does on its own; the caller chooses nothing.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:34",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/workspace-rows/paired-server-rows-producer.ts:125-231",
    ),
  }),
  entry("rpc:sidebarInputs.read", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Reads a page of the host's sidebar feed, from `cursor` or `pageToken`. Orca refuses every caller but the host's own window or phone, and a call with no connection id; the caller's connection stays subscribed to the feed until it closes, which replaces no other subscriber.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:69",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/feed/sidebar-inputs-feed.ts:54-67",
    ),
  }),
  entry("rpc:sidebarInputs.repoIcons", "read", {
    reason:
      "Returns the project icons Orca has saved, as small data URLs, for the icon ids it publishes. `ids` can only pick among the saved icons; a saved https icon is fetched from its saved address and cached in memory.",
    source: rpcSource(
      "sidebar-inputs/sidebar-repo-icons.ts:7",
      "src/main/runtime/sidebar-inputs/repo-icons/repo-icon-data-urls.ts:40-80",
      "src/main/runtime/sidebar-inputs/repo-icons/repo-icon-remote-fetch.ts",
    ),
  }),
  entry("rpc:sidebarInputs.reportView", "write", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Records which workspaces and tabs the caller's window shows, until its connection closes or `presentForMs` runs out. The host raises no unread flag on what a client shows, so a caller can keep any workspace's or tab's unread flag from being raised. A call with no connection id is refused.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:120",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/temporal/workspace-viewers.ts:16-35",
    ),
  }),
  entry("rpc:sidebarInputs.reviewFacts", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns each workspace's pull-request facts, built from Orca's saved pull-request cache and its resolved workspaces; it fetches nothing.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:53",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/workspace-facts/orca-runtime-workspace-review-facts.ts:5-22",
    ),
  }),
  entry("rpc:sidebarInputs.temporal", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the host's in-memory snapshot of the sidebar's time-based state (the current list session and which sleeping rows it keeps); it changes nothing.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:61",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/orca-runtime-sidebar-temporal.ts:116-118",
    ),
  }),
  entry("rpc:sidebarInputs.workspaceCreations", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the host's in-memory list of workspace creations in progress; it changes nothing.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:112",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/workspaces/lifecycle/workspace-lifecycle-queue.ts:147",
    ),
  }),
  entry("rpc:sidebarInputs.workspaceRows", "read", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Returns the host's workspace rows after any scan already asked for settles; it starts no scan.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:41",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/workspace-rows/workspace-rows-producer.ts:142-150",
    ),
  }),
  entry("rpc:sidebarSession.begin", "write", {
    reason:
      "Registered only in builds with Orca's main-owned sidebar switch on; shipped builds at the pin have it off. Starts a new sidebar list session under `sessionId`, which resets the host's record of which sleeping rows the sidebar keeps showing, for every client.",
    source: rpcSource(
      "sidebar-inputs/sidebar-inputs.ts:102",
      "src/shared/sidebar-list/feed/sidebar-inputs-switch.ts:1-10",
      "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:23",
      "src/main/runtime/sidebar-inputs/orca-runtime-sidebar-temporal.ts:124-126",
      "src/main/runtime/sidebar-inputs/temporal/sidebar-retention-owner.ts:62-73",
    ),
  }),
];
