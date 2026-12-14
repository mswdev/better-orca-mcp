import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--hook` on a webhook read: the webhook read. */
const HOOK_REASON = "The webhook to read (src/cli/webhooks/webhooks.ts:137,146,170).";

/** `automations list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const AUTOMATIONS_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `automations runs` calls only read: which automation and a page of its runs. */
const AUTOMATIONS_RUNS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "cursor",
      reason: "Continues from an earlier page's cursor (src/cli/automations/automations.ts:294).",
    },
    {
      name: "id",
      reason: "The automation whose runs are listed (src/cli/automations/automations.ts:292).",
    },
    {
      name: "limit",
      reason: "How many runs per page (src/cli/automations/automations.ts:293).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `automations show` calls only read: which automation. */
const AUTOMATIONS_SHOW_RULE: ArgumentRule = {
  plainFlags: [
    { name: "id", reason: "The automation to show (src/cli/automations/automations.ts:125-127)." },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `automations trigger-options` calls only read: an event source and a bot. */
const AUTOMATIONS_TRIGGER_OPTIONS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "bot",
      reason:
        "Adds which connectors that bot has, looked up in the roster (src/cli/automations/automation-event-triggers-cli.ts:30-31).",
    },
    {
      name: "source",
      reason:
        "Narrows the answer to one event source, which the CLI answers itself (src/cli/automations/automation-event-triggers-cli.ts:29,42).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `webhooks calls` calls only read: which webhook and, optionally, one call. */
const WEBHOOKS_CALLS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "call",
      reason:
        "Shows one call's text instead of the list; reading it marks nothing (src/cli/webhooks/webhooks.ts:147-150; src/main/webhooks/webhook-call-inspection.ts:23-40).",
    },
    { name: "hook", reason: HOOK_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `webhooks check` calls only read: which webhook. */
const WEBHOOKS_CHECK_RULE: ArgumentRule = {
  plainFlags: [{ name: "hook", reason: HOOK_REASON }],
  otherFlags: [
    {
      name: "on",
      reason:
        "A trial filter rule the recent calls are sorted by, read only (src/cli/webhooks/webhooks.ts:85-96,168); the backend refuses --on as a target-selection flag.",
    },
  ],
  otherwise: "write",
};

/** Which `webhooks list` calls only read: which bot. */
const WEBHOOKS_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "bot",
      reason: "The bot whose webhooks are listed (src/cli/webhooks/webhooks.ts:119).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/**
 * Which `automations edit` calls stay `exec`: every flag but `--on`. `--on` replaces the automation's
 * event triggers, and a list without its current webhook drops that webhook's address for good, as
 * `automation.update` does.
 */
const AUTOMATIONS_EDIT_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "name",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "prompt",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "provider",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "agent",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "model",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "effort",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "extra-agent-args",
      reason:
        "Sets what the automation runs, a field of the edit other than `on`; `automations show` reads the old value back (src/cli/automations/automations.ts:199-209).",
    },
    {
      name: "setup",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "workspace-mode",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "base-branch",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "reuse-session",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "fresh-session",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "source-context",
      reason:
        "Sets how a run sets up its workspace, a field of the edit other than `on` (src/cli/automations/automations.ts:193,201,210-217).",
    },
    {
      name: "trigger",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "schedule",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "day",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "time",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "timezone",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "once",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "by",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "missed-run-grace-minutes",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "enabled",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "disabled",
      reason:
        "Sets the schedule, a one-off run or whether it runs, fields of the edit other than `on` that a later edit restores (src/cli/automations/automations.ts:196,198,218-223).",
    },
    {
      name: "precheck",
      reason:
        "Sets the pre-check command a run starts with, as `automations create` can (src/cli/automations/automations.ts:204,229,251).",
    },
    {
      name: "precheck-timeout",
      reason:
        "Sets the pre-check command a run starts with, as `automations create` can (src/cli/automations/automations.ts:204,229,251).",
    },
    {
      name: "runs-in",
      reason:
        "Sets the bot chat a bot automation runs in and reports to, through the edit's `bot` target (src/cli/automations/automations.ts:199,236-240,252).",
    },
    {
      name: "results-to",
      reason:
        "Sets the bot chat a bot automation runs in and reports to, through the edit's `bot` target (src/cli/automations/automations.ts:199,236-240,252).",
    },
    {
      name: "repo",
      reason:
        "Chooses the repository or workspace the automation runs in (src/cli/automations/automations.ts:194,211-214,241).",
    },
    {
      name: "project",
      reason:
        "Chooses the repository or workspace the automation runs in (src/cli/automations/automations.ts:194,211-214,241).",
    },
    {
      name: "workspace",
      reason:
        "Chooses the repository or workspace the automation runs in (src/cli/automations/automations.ts:194,211-214,241).",
    },
    { name: "id", reason: "The automation to edit (src/cli/automations/automations.ts:202)." },
  ],
  otherFlags: [
    {
      name: "on",
      reason:
        "Replaces the event triggers; a list without the current webhook, or `none`, drops it and its address for good. The backend refuses it from callers today, as a flag that chooses a runtime on orchestration commands, so this class matters only if that changes (src/cli/automations/automations.ts:197,221; src/cli/automations/automation-event-triggers-cli.ts:47-63; src/main/webhooks/webhook-hooks.ts:114-131).",
    },
    {
      name: "host",
      reason:
        "Routes the edit to a paired server or chooses its execution host (src/cli/automations/automations.ts:194,241); the backend sets it itself.",
    },
    {
      name: "project-host-setup",
      reason:
        "Chooses the host setup of a project destination (src/cli/automations/automations.ts:194,241); the backend refuses it from callers.",
    },
  ],
  otherwise: "destructive",
};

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
      "Changes what an automation runs, its prompt, commands and schedule (automation.update). With `--on` it is `destructive`, as `automation.update` is: a trigger list without the current webhook drops its address for good.",
    source:
      "src/cli/specs/automations.ts:127; src/cli/automations/automations.ts:192-254; src/main/webhooks/webhook-hooks.ts:114-131",
    argumentRule: AUTOMATIONS_EDIT_RULE,
  }),
  entry("cli:automations list", "read", {
    reason: "Lists scheduled automations (automation.list).",
    source: "src/cli/specs/automations.ts:23; src/cli/automations/automations.ts",
    argumentRule: AUTOMATIONS_LIST_RULE,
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
    argumentRule: AUTOMATIONS_RUNS_RULE,
  }),
  entry("cli:automations show", "read", {
    reason: "Shows one automation (automation.show).",
    source: "src/cli/specs/automations.ts:30; src/cli/automations/automations.ts",
    argumentRule: AUTOMATIONS_SHOW_RULE,
  }),
  entry("cli:automations trigger-options", "read", {
    reason: "Lists the events a bot automation can start on (bots.list).",
    source: "src/cli/specs/automations.ts:172; src/cli/automations/automations.ts",
    argumentRule: AUTOMATIONS_TRIGGER_OPTIONS_RULE,
  }),
  entry("cli:automations watch-pr", "exec", {
    reason:
      "Creates and runs an automation that starts an agent when a pull request needs it (automation.create, automation.runNow).",
    source: "src/cli/specs/automations.ts:96; src/cli/automations/automations.ts",
  }),
  entry("cli:webhooks calls", "read", {
    reason: "Hidden: lists a webhook's recent calls (webhooks.calls, webhooks.call).",
    source: "src/cli/specs/webhooks.ts:27; src/cli/webhooks/webhooks.ts",
    argumentRule: WEBHOOKS_CALLS_RULE,
  }),
  entry("cli:webhooks check", "read", {
    reason:
      "Hidden: counts the recent calls a webhook's filters match; changes no filter (webhooks.check).",
    source: "src/cli/specs/webhooks.ts:37; src/cli/webhooks/webhooks.ts",
    argumentRule: WEBHOOKS_CHECK_RULE,
  }),
  entry("cli:webhooks list", "read", {
    reason: "Hidden: lists a bot's webhooks (webhooks.list).",
    source: "src/cli/specs/webhooks.ts:11; src/cli/webhooks/webhooks.ts",
    argumentRule: WEBHOOKS_LIST_RULE,
  }),
  entry("cli:webhooks show", "write", {
    reason:
      "Hidden: shows a webhook and its last call (webhooks.card), and saves the cloud's view of the hook (its state, epoch, automation and bot) into this host's webhook ledger whenever it is news; the ledger's state decides whether a pausing hook stays in the host's next hello to the cloud.",
    source:
      "src/cli/specs/webhooks.ts:19; src/cli/webhooks/webhooks.ts:135-138; src/main/runtime/rpc/methods/webhooks.ts:40-46; src/main/webhooks/webhook-host-service.ts:164-168,262-267; src/main/webhooks/webhook-hooks.ts:168-177; src/main/webhooks/webhook-host-ledger.ts:137-160",
  }),
];
