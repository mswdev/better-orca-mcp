import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the managed runtime methods (`managedRuntime`): Orca's own copies of agent CLIs and chat servers on the host, installed, cancelled, removed and followed. */
export const RPC_MANAGED_RUNTIME_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:managedRuntime.cancel", "admin", {
    reason:
      "Orca requires host administration. Cancels a running install of Orca's copy of an agent's program, by operation id; a removal cannot be cancelled, and an install already committed still succeeds.",
    source: rpcSource(
      "host-management/managed-runtime-install.ts:298",
      "src/main/runtime/rpc/methods/host-management/managed-runtime-install.ts:297-309",
      "src/main/node-runtime/managed-runtime-installation.ts:226-241",
    ),
  }),
  entry("rpc:managedRuntime.install", "admin", {
    reason:
      "Orca requires host administration. Downloads and installs Orca's own copy of an agent's CLI or chat server, a program later chats run. The fetch rule's floor is `exec`: (1) holds, as Orca chooses the folder under its own data folder; (3) holds, as the caller names only the agent and program and the address comes from Orca's built-in pin or the agent's published release; (2) fails, because an agent listed in the ACP Registry ships a whole archive, with an address and checksum from that registry, which the host's tar or unzip unpacks with no check of where each entry lands. Host administration keeps it `admin`. It keeps the current and previous releases, so chats on the older one keep running it.",
    source: rpcSource(
      "host-management/managed-runtime-install.ts:287",
      "src/main/runtime/rpc/methods/host-management/managed-runtime-install.ts:286-296",
      "src/main/node-runtime/managed-runtime-installation.ts:258-310",
      "src/main/node-runtime/managed-runtime-installation.ts:340-348",
      "src/main/node-runtime/managed-runtime-release-install.ts:100-200",
      "src/main/node-runtime/runtime-archive-download.ts:23-44",
      "src/main/acp/registry/acp-registry-managed-runtime.ts:95-110",
    ),
  }),
  entry("rpc:managedRuntime.remove", "destructive", {
    reason:
      "Orca requires host administration. A named removal: it stops every running chat of that agent on this host, cancelling any turn in progress (the chats stay and restart on their next message), then deletes Orca's copies of the agent's program and their update record. A later install downloads the release Orca pins, or the latest one for an agent that follows its latest release, so a removed older version may not come back. The agent's own sign-in and settings live elsewhere and stay.",
    source: rpcSource(
      "host-management/managed-runtime-install.ts:311",
      "src/main/runtime/rpc/methods/host-management/managed-runtime-install.ts:310-325",
      "src/main/node-runtime/managed-runtime-installation.ts:312-324",
      "src/main/runtime/agent-session/lifecycle/structured-agent-chat-stop.ts:3-17",
      "src/main/node-runtime/managed-runtime-auto-update.ts:146-152",
      "src/main/node-runtime/managed-runtime-latest-release.ts:53-59",
      "src/main/claude/managed-runtime/claude-managed-runtime.ts:122",
    ),
  }),
  entry("rpc:managedRuntime.subscribe", "write", {
    reason:
      "Subscribing streams the install state of Orca's own copy of an agent's CLI or chat server on this host. It installs nothing, but a new stream under the same connection, request id and agent ends the earlier one; the local socket sends no connection id, so any local caller that reuses a request id ends that caller's stream.",
    source: rpcSource(
      "host-management/managed-runtime-install.ts:273",
      "src/main/runtime/rpc/methods/host-management/managed-runtime-install.ts:273-285",
      "src/main/runtime/rpc/methods/host-management/managed-runtime-install-stream.ts:21-34",
      "src/main/runtime/rpc/dispatch/dispatcher-stream-options.ts:50-57",
      "src/main/runtime/client/runtime-subscription-registry.ts:36-76",
    ),
  }),
];
