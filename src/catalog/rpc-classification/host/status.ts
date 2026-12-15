import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/**
 * Classification of the runtime's status, event, diagnostic and agent-detection methods:
 * `status`, `runtime`, `runtimeEnvironment`, `environment`, `preflight`, `diagnostics`, `stats` and
 * `usage`.
 */
export const RPC_STATUS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:diagnostics.memory", "read", {
    reason: "Returns the runtime's memory snapshot.",
    source: rpcSource("host-management/diagnostics.ts:6"),
  }),
  entry("rpc:environment.doctor", "exec", {
    reason:
      "Reads project files under a caller-named path and runs tool probes there, after re-reading the login shell.",
    source: rpcSource(
      "host-management/environment-doctor.ts:10",
      "src/main/environment-doctor/environment-doctor.ts:36",
      "src/main/environment-doctor/environment-doctor-host.ts:26",
    ),
  }),
  entry("rpc:preflight.agentModels", "exec", {
    reason:
      "Lists the models an installed agent offers on the workspace's host, waiting for a listing that can start the agent's CLI headless, such as a short-lived Codex app-server.",
    source: rpcSource(
      "preflight/preflight.ts:50",
      "preflight/workspace-agent-models.ts:44",
      "src/main/codex/structured/catalog/codex-model-catalog-probe.ts:135",
    ),
  }),
  entry("rpc:preflight.check", "read", {
    reason: "Checks which required tools the host has installed.",
    source: rpcSource("preflight/preflight.ts:58"),
  }),
  entry("rpc:preflight.detectAgents", "write", {
    reason:
      "Detects installed agents; with a project it resolves the project's launch context, which boots a stopped WSL distro.",
    source: rpcSource("preflight/preflight.ts:65", "preflight/preflight-workspace-target.ts:11"),
  }),
  entry("rpc:preflight.detectRemoteAgents", "exec", {
    reason: "Connects to a caller-named saved SSH connection and runs agent detection there.",
    source: rpcSource("preflight/preflight.ts:82"),
  }),
  entry("rpc:preflight.detectRemoteWindowsTerminalCapabilities", "exec", {
    reason: "Connects to a caller-named saved SSH connection and probes its terminal there.",
    source: rpcSource("preflight/preflight.ts:90"),
  }),
  entry("rpc:preflight.installedAgents", "read", {
    reason:
      "Lists the agents installed on a workspace's host; it refuses to start a stopped WSL distro.",
    source: rpcSource("preflight/preflight.ts:43", "preflight/preflight-workspace-target.ts:11"),
  }),
  entry("rpc:preflight.refreshAgents", "write", {
    reason:
      "Re-detects installed agents on a workspace's host and refreshes the cached list; with `userInitiated` it also drops running model listings and marks every model catalog stale, so the next reads start agent CLIs again.",
    source: rpcSource(
      "preflight/preflight.ts:97",
      "src/main/preflight/workspace-agent-detection.ts:226",
      "src/main/native-chat/agent-model-catalog/agent-model-catalog-inputs.ts:109",
    ),
  }),
  entry("rpc:runtime.automaticWork.resume", "exec", {
    reason: "Resumes the host's paused automatic work, which runs automations and their agents.",
    source: rpcSource("automations/automatic-work.ts:16"),
  }),
  entry("rpc:runtime.automaticWork.status", "read", {
    reason: "Reports whether automatic work is paused.",
    source: rpcSource("automations/automatic-work.ts:7"),
  }),
  entry("rpc:runtime.clientCapabilities.update", "write", {
    reason: "Changes the capabilities the runtime credits the calling connection with.",
    source: rpcSource("client-events/runtime-client-capabilities.ts:7"),
  }),
  entry("rpc:runtime.clientEvents.claimLegacyJournalRetirement", "write", {
    reason:
      "Claims, settles or backs off a relayed journal-retirement event for the calling device.",
    source: rpcSource("client-events/client-events.ts:213"),
  }),
  entry("rpc:runtime.clientEvents.subscribe", "write", {
    reason:
      "Streams every client event; subscribing can register the caller as a host for browser pages and card rendering, which changes the runtime.",
    source: rpcSource("client-events/client-events.ts:63"),
  }),
  entry("rpc:runtime.clientEvents.unsubscribe", "write", {
    reason:
      "Ends a client-event subscription by id. Orca refuses an id that does not carry the caller's connection; a call with no connection id, as on the local socket, may end any subscription whose id carries the shared key `inproc`, and ids end in a running number.",
    source: rpcSource(
      "client-events/client-events.ts:245",
      "src/main/runtime/rpc/methods/client-events/client-events.ts:159,245-258",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:51-63",
    ),
  }),
  entry("rpc:runtimeEnvironment.wakeRecipeVm", "exec", {
    reason: "Wakes a caller-named saved recipe environment's VM, running its recipe's lifecycle.",
    source: rpcSource(
      "host-management/recipe-vm-wake.ts:13",
      "src/main/runtime/construction/desktop-workspace-services.ts:58",
    ),
  }),
  entry("rpc:stats.summary", "read", {
    reason: "Returns the runtime's usage statistics summary.",
    source: rpcSource("host-management/stats.ts:5"),
  }),
  entry("rpc:status.get", "read", {
    reason: "Returns the runtime's status, or only its id with probe.",
    source: rpcSource("host-management/status.ts:16"),
  }),
  entry("rpc:usage.call", "write", {
    reason:
      "Calls the usage service by provider and action, including setEnabled and refresh, which change its state.",
    source: rpcSource(
      "host-management/usage-analytics.ts:8",
      "src/shared/backend/backend-service-contract.ts:64",
    ),
  }),
];
