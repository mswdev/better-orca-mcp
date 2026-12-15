import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The handlers of the relayed-server methods. */
const RELAY_HOSTS = "pairing/mobile-relay-hosts.ts";

/** The desktop's catalog of the paired servers a phone reaches through it. */
const HOST_CATALOG = "src/main/runtime/mobile-desktop-relay/mobile-relay-host-catalog.ts";

/** Classification of the phone relay (`mobileRelay`): what a desktop shows a phone of the paired servers it relays to, and its sidebar's projects. */
export const RPC_MOBILE_RELAY_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:mobileRelay.hosts.list", "read", {
    reason:
      "Lists the paired servers a phone can reach through this desktop, with their labels, health and relay state, from what the desktop already knows. For a phone that hears row changes, Orca also notes the call so it can tell the phone when the list changes, until the phone disconnects.",
    source: rpcSource(`${RELAY_HOSTS}:27-50`, `${HOST_CATALOG}:178-230`),
  }),
  entry("rpc:mobileRelay.hosts.unwatchRows", "write", {
    reason:
      "Stops the row-change notices this desktop holds for the caller's own connection; a call with no connection id does nothing.",
    source: rpcSource(`${RELAY_HOSTS}:81-92`),
  }),
  entry("rpc:mobileRelay.hosts.worktrees", "admin", {
    reason:
      "Returns the workspace rows of the paired server `hostId` names. When the desktop's copy is stale, the desktop calls that server with its own pairing and fetches them, so the call reaches another Orca server; a value that names no paired server answers no rows.",
    source: rpcSource(`${RELAY_HOSTS}:51-80`, `${HOST_CATALOG}:267-304`),
  }),
  entry("rpc:mobileRelay.projectSections", "read", {
    reason:
      "Returns the projects and sections this host's sidebar shows, with the paired servers' projects the desktop already holds, or the host's own store before a window has published one.",
    source: rpcSource("mobile-delivery/mobile-project-sections.ts"),
  }),
];
