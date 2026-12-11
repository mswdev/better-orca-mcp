import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca automations` and `orca webhooks`, one row per command path and alias. */
export const AUTOMATIONS_ROWS: readonly ClassificationEntry[] = [
  entry("cli:automations cancel-run", "write", {
    reason: "Marks a run Orca still shows as running cancelled (automation.cancelRun).",
    source: "src/cli/specs/automations.ts:210; src/cli/automations/automations.ts",
  }),
  entry("cli:automations create", "exec", {
    reason:
      "Schedules an agent to run a caller prompt, with setup and pre-check commands (automation.create).",
    source: "src/cli/specs/automations.ts:38; src/cli/automations/automations.ts",
  }),
  entry("cli:automations delete", "destructive", {
    reason: "Alias of automations remove.",
    source:
      "src/cli/specs/automations.ts:184; src/cli/automations/automations.ts (alias of automations remove)",
  }),
  entry("cli:automations edit", "exec", {
    reason:
      "Changes what an automation runs, its prompt, commands and schedule (automation.update).",
    source: "src/cli/specs/automations.ts:127; src/cli/automations/automations.ts",
  }),
  entry("cli:automations list", "read", {
    reason: "Lists scheduled automations (automation.list).",
    source: "src/cli/specs/automations.ts:23; src/cli/automations/automations.ts",
  }),
  entry("cli:automations remove", "destructive", {
    reason:
      "Removes an automation and its run history; Orca marks it destructive (automation.delete).",
    source: "src/cli/specs/automations.ts:184; src/cli/automations/automations.ts",
  }),
  entry("cli:automations run", "exec", {
    reason: "Runs an automation now, starting its agent (automation.runNow).",
    source: "src/cli/specs/automations.ts:194; src/cli/automations/automations.ts",
  }),
  entry("cli:automations runs", "read", {
    reason: "Lists an automation's run history (automation.runs).",
    source: "src/cli/specs/automations.ts:222; src/cli/automations/automations.ts",
  }),
  entry("cli:automations show", "read", {
    reason: "Shows one automation (automation.show).",
    source: "src/cli/specs/automations.ts:30; src/cli/automations/automations.ts",
  }),
  entry("cli:automations trigger-options", "read", {
    reason: "Lists the events a bot automation can start on (bots.list).",
    source: "src/cli/specs/automations.ts:172; src/cli/automations/automations.ts",
  }),
  entry("cli:automations watch-pr", "exec", {
    reason:
      "Creates and runs an automation that starts an agent when a pull request needs it (automation.create, automation.runNow).",
    source: "src/cli/specs/automations.ts:96; src/cli/automations/automations.ts",
  }),
  entry("cli:webhooks calls", "read", {
    reason: "Hidden: lists a webhook's recent calls (webhooks.calls, webhooks.call).",
    source: "src/cli/specs/webhooks.ts:27; src/cli/webhooks/webhooks.ts",
  }),
  entry("cli:webhooks check", "read", {
    reason:
      "Hidden: counts the recent calls a webhook's filters match; changes no filter (webhooks.check).",
    source: "src/cli/specs/webhooks.ts:37; src/cli/webhooks/webhooks.ts",
  }),
  entry("cli:webhooks list", "read", {
    reason: "Hidden: lists a bot's webhooks (webhooks.list).",
    source: "src/cli/specs/webhooks.ts:11; src/cli/webhooks/webhooks.ts",
  }),
  entry("cli:webhooks show", "read", {
    reason: "Hidden: shows a webhook and its last call (webhooks.card).",
    source: "src/cli/specs/webhooks.ts:19; src/cli/webhooks/webhooks.ts",
  }),
];
