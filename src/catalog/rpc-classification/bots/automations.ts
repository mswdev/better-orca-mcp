import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of scheduled automations (`automation`): saved schedules that start an agent on a prompt, with setup and pre-check commands; the same classes as the `automations` CLI commands. */
export const RPC_AUTOMATION_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:automation.cancelRun", "write", {
    reason: "Marks a run Orca still shows as running cancelled.",
    source: rpcSource("automations/automations.ts:182"),
  }),
  entry("rpc:automation.create", "exec", {
    reason:
      "Schedules an agent to run a caller prompt, with setup and pre-check commands. `callerSessionId` can name any chat on the host, which then shows the saved automation and can become the automation's target chat.",
    source: rpcSource("automations/automations.ts:111"),
  }),
  entry("rpc:automation.delete", "destructive", {
    reason: "Removes an automation and its run history.",
    source: rpcSource("automations/automations.ts:158"),
  }),
  entry("rpc:automation.list", "read", {
    reason:
      "Lists scheduled automations, with each one-time wait whose run has started, from Orca's automation store. It keeps a memo of the full list keyed on the store's own state; `selector` only filters that list afterwards, so no caller can change what a later read sees.",
    source: rpcSource(
      "automations/automations.ts:75",
      "src/main/persistence/loading-store/automation-state/automation-persistence.ts:108-119",
      "src/main/persistence/scheduling-automations/automation-owner-projection.ts:159-203",
      "src/main/runtime/rpc/google-rules-for-client.ts:8-27",
    ),
  }),
  entry("rpc:automation.runNow", "exec", {
    reason: "Runs an automation now, starting its agent.",
    source: rpcSource("automations/automations.ts:170"),
  }),
  entry("rpc:automation.runs", "read", {
    reason:
      "Lists an automation's run history, or shows one run, from Orca's automation store; `expectedOwner` is checked against the saved owner without contacting it, and `preview` only cuts each row's output to a preview. It changes nothing.",
    source: rpcSource(
      "automations/automations.ts:195",
      "src/main/runtime/workspaces/persisted-surfaces/automation-api-operations.ts:28-86",
      "src/main/persistence/scheduling-automations/automation-owner-projection.ts:247-265",
    ),
  }),
  entry("rpc:automation.show", "read", {
    reason:
      "Shows one automation and its owner metadata, from Orca's automation store; `expectedOwner` is checked against the saved owner without contacting it and only refuses a mismatch. It changes nothing.",
    source: rpcSource(
      "automations/automations.ts:95",
      "src/main/runtime/workspaces/persisted-surfaces/automation-api-operations.ts:88-92",
      "src/main/persistence/scheduling-automations/automation-owner-projection.ts:247-265",
    ),
  }),
  entry("rpc:automation.update", "destructive", {
    reason:
      "Changes what an automation runs: its prompt, commands, agent and schedule. An `updates.on` without the automation's current webhook trigger drops that webhook, and its address is gone for good: Orca refuses an update that names the old hook again, and leaving the id out makes a new address. `callerSessionId` can name any chat on the host, which then shows the saved automation.",
    source: rpcSource(
      "automations/automations.ts:141",
      "src/main/webhooks/automation-webhook-saves.ts:44-51",
      "src/main/webhooks/webhook-hooks.ts:114-131",
    ),
  }),
];
