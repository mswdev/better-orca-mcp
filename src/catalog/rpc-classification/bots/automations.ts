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
      "Lists scheduled automations, with each one-time wait whose run has started, from Orca's automation store; it changes nothing.",
    source: rpcSource(
      "automations/automations.ts:75",
      "src/main/runtime/integrations/automations/runtime-automation-controller.ts:101-106",
    ),
  }),
  entry("rpc:automation.runNow", "exec", {
    reason: "Runs an automation now, starting its agent.",
    source: rpcSource("automations/automations.ts:170"),
  }),
  entry("rpc:automation.runs", "read", {
    reason:
      "Lists an automation's run history, or shows one run, from Orca's automation store; `preview` only cuts each row's output to a preview. It changes nothing.",
    source: rpcSource(
      "automations/automations.ts:195",
      "src/main/runtime/integrations/automations/runtime-automation-controller.ts:80-99",
    ),
  }),
  entry("rpc:automation.show", "read", {
    reason:
      "Shows one automation and its owner metadata, from Orca's automation store; `expectedOwner` only refuses a mismatch. It changes nothing.",
    source: rpcSource(
      "automations/automations.ts:95",
      "src/main/runtime/integrations/automations/runtime-automation-controller.ts:108-118",
    ),
  }),
  entry("rpc:automation.update", "exec", {
    reason:
      "Changes what an automation runs: its prompt, commands, agent and schedule. `callerSessionId` can name any chat on the host, which then shows the saved automation.",
    source: rpcSource("automations/automations.ts:141"),
  }),
];
