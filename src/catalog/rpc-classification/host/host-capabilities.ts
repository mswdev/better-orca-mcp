import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the host's own methods (`host`): its platform and shells, and what a paired desktop declares about itself and learns of other desktops. */
export const RPC_HOST_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:host.declareAccount", "admin", {
    reason:
      "Only a paired device can call it, about itself. It says which Orca account the device's desktop is signed in to, with its computer's name; Orca saves the claim on the device's paired row and its connection. `account` can name any account: Orca does not check the claim, and a claim matching the host's own account makes the device's messages in a shared bot's chat count as the owner's. `clientInstanceId` can name any desktop installation; Orca names the phones that installation relays from the claim.",
    source: rpcSource(
      "pairing/pairing.ts:139",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:220-238",
      "src/shared/remote-runtime/pairing/paired-desktop-account-contract.ts:4-24",
      "src/main/runtime/rpc/callers/rpc-caller-typed-by.ts:9-50",
      "src/main/bots/bot-typed-in-orca.ts:93-108",
    ),
  }),
  entry("rpc:host.declareClient", "write", {
    reason:
      "Only a paired desktop's authenticated connection can call it. It tags that connection as a desktop installation, which other desktops then see by the row's name in their peer list, and which a phone sync without its own `clientInstanceId` acts for. `clientInstanceId` can name any installation, and Orca ends that installation's reconnect grace.",
    source: rpcSource(
      "pairing/pairing.ts:174",
      "src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts:104-120",
      "src/main/runtime/rpc/server/pairing/declared-desktop-clients.ts:31-34",
      "src/main/runtime/rpc/server/pairing/declared-desktop-clients.ts:84-115",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:247-252",
    ),
  }),
  entry("rpc:host.gitBash.isAvailable", "read", {
    reason:
      "Returns whether Git Bash is installed on this Windows host, by looking for its executable, and caches the answer. It changes nothing else.",
    source: rpcSource(
      "host-management/host-capabilities.ts:38",
      "src/main/pty/shell-startup/git-bash.ts:57-62",
    ),
  }),
  entry("rpc:host.peerDesktops", "read", {
    reason:
      "Only a paired desktop's authenticated connection can call it. Returns the names of the other desktop installations connected to this host, or reconnecting within a minute; never their credentials. `clientInstanceId` can name any installation, which only leaves that one out of the list. It changes nothing.",
    source: rpcSource(
      "pairing/pairing.ts:161",
      "src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts:104-120",
      "src/main/runtime/rpc/server/pairing/declared-desktop-clients.ts:84-136",
    ),
  }),
  entry("rpc:host.platform", "read", {
    reason: "Returns the host's operating system platform. It changes nothing.",
    source: rpcSource(
      "host-management/host-capabilities.ts:9",
      "src/main/runtime/rpc/methods/host-management/host-capabilities.ts:8-14",
    ),
  }),
  entry("rpc:host.pwsh.isAvailable", "read", {
    reason:
      "Returns whether PowerShell 7 is installed on this Windows host, by looking for its executable. It changes nothing.",
    source: rpcSource(
      "host-management/host-capabilities.ts:31",
      "src/main/providers/shell-launch/windows/powershell-launch-async.ts:108-112",
    ),
  }),
  entry("rpc:host.wsl.isAvailable", "read", {
    reason:
      "Returns whether WSL is installed and answers on this host. On Windows it asks `wsl.exe --status`, which starts no distro, and caches the answer; elsewhere it answers false. It changes nothing a later read sees beyond that cache.",
    source: rpcSource(
      "host-management/host-capabilities.ts:17",
      "src/main/wsl/discovery/wsl-availability.ts:113-163",
    ),
  }),
  entry("rpc:host.wsl.listDistros", "read", {
    reason:
      "Lists the WSL distros registered on this host with `wsl.exe --list --quiet`, which starts none, and caches the list. It changes nothing a later read sees beyond that cache.",
    source: rpcSource(
      "host-management/host-capabilities.ts:24",
      "src/main/wsl/discovery/distro-catalog.ts:155-208",
    ),
  }),
];
