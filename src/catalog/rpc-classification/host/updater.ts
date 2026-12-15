import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the updater methods (`updater`): this host's own app or server update, checked, downloaded and installed by a remote client, and what the restart would stop. */
export const RPC_UPDATER_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:updater.check", "admin", {
    reason:
      "Orca requires host administration and refuses a check the managed update policy rules out. Asks Orca's release feed for a newer build of this host. On a desktop app, `targetTag` pins the check to that release, `ignoreUpdateDelay` skips the team policy's delay once, `includePerfPrerelease` checks performance prereleases once, and `includePrerelease` makes this run's later background checks include prereleases. A required team update it finds starts downloading and, once downloaded, restarts the app at the team policy's deadline, as the same update found by a background check would. A headless server needs `targetTag`, the version a desktop holding the team update policy chose, and clears its update notice first.",
    source: rpcSource(
      "updater/updater.ts:23",
      "src/main/runtime/rpc/methods/updater/updater.ts:23-29",
      "src/main/runtime/hosts/management/remote-server-updater.ts:113-121",
      "src/main/updater/lifecycle/updater-remote-status.ts:69-80",
      "src/main/updater/lifecycle/updater-menu-checks.ts:16-80",
      "src/main/updater/lifecycle/updater-scheduling.ts:190-197",
      "src/main/updater/lifecycle/updater-download-install.ts:84-100",
      "src/main/updater/lifecycle/updater-required-restart.ts:1-40",
      "src/main/orcad/updates/orcad-remote-updater.ts:131-160",
      "src/main/orcad/updates/orcad-remote-updater.ts:256-262",
    ),
  }),
  entry("rpc:updater.download", "admin", {
    reason:
      "Orca requires host administration. Downloads the build the last check found. On a desktop app the app's updater fetches it from Orca's release feed. On a headless server the fetch rule holds: (1) Orca chooses the staging folder; (2) it refuses any archive entry that is not a plain file or folder, or whose path is absolute or holds `..`; (3) the address and checksum come from Orca's own release page, and the caller names no address.",
    source: rpcSource(
      "updater/updater.ts:30",
      "src/main/runtime/rpc/methods/updater/updater.ts:30-36",
      "src/main/runtime/hosts/management/remote-server-updater.ts:123-127",
      "src/main/updater/lifecycle/updater-remote-status.ts:81-90",
      "src/main/orcad/updates/orcad-remote-updater.ts:169-190",
      "src/main/orcad/updates/orcad-remote-updater.ts:263-275",
      "src/main/orcad/updates/orcad-release-archive.ts:99-137",
      "src/main/orcad/updates/orcad-release-tar.ts:17-33",
      "src/main/orcad/updates/orcad-release-source.ts:8-11",
      "src/main/orcad/updates/orcad-release-source.ts:269-270",
    ),
  }),
  entry("rpc:updater.getStatus", "read", {
    reason:
      "Reports this host's app version, whether it can update itself and why not, and the updater's state, from memory and the managed update policy. It takes no parameters; an updater that fails to load reports itself unavailable.",
    source: rpcSource(
      "updater/updater.ts:16",
      "src/main/runtime/rpc/methods/updater/updater.ts:16-22",
      "src/main/runtime/hosts/management/remote-server-updater.ts:86-111",
      "src/main/updater/lifecycle/updater-remote-status.ts:52-60",
      "src/main/orcad/updates/orcad-remote-updater.ts:94-100",
    ),
  }),
  entry("rpc:updater.install", "destructive", {
    reason:
      "Orca requires host administration and refuses an install the managed update policy rules out. Restarts this host onto the downloaded build; `expectedVersion` refuses a different staged build. A desktop app restarts whatever is running, unlike an automatic install, which waits: the restart ends the chats quit stops, the terminals the app runs in its own process and its plain SSH terminals, which updater.restartImpact names. A headless server refuses while the restart would end a terminal.",
    source: rpcSource(
      "updater/updater.ts:37",
      "src/main/runtime/rpc/methods/updater/updater.ts:37-43",
      "src/main/runtime/hosts/management/remote-server-updater.ts:129-137",
      "src/main/updater/lifecycle/updater-remote-status.ts:91-116",
      "src/main/orcad/updates/orcad-remote-updater.ts:276-300",
      "src/main/orcad/updates/orcad-remote-updater.ts:205-240",
      "src/main/orcad/updates/orcad-terminal-restart-safety.ts:84-130",
      "src/main/updater/lifecycle/updater-download-install.ts:23-66",
      "src/main/updater/lifecycle/updater-install-support.ts:150-175",
      "src/main/runtime/hosts/management/update-restart-impact.ts:7-19",
    ),
  }),
  entry("rpc:updater.restartImpact", "read", {
    reason:
      "Names what an update restart would stop: the chats quit stops, the terminals the host runs in its own process and its plain SSH terminals with their saved labels. It takes no parameters and reads memory only.",
    source: rpcSource(
      "updater/updater.ts:45",
      "src/main/runtime/rpc/methods/updater/updater.ts:44-51",
      "src/main/runtime/hosts/management/update-restart-impact.ts:7-19",
    ),
  }),
];
