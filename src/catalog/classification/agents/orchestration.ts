import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** Lifecycle payload fields for `worker_done` and heartbeats (`message-payload.ts:8-13`). */
const LIFECYCLE_FIELD_REASON =
  "A lifecycle payload field that worker_done and heartbeats act on (src/cli/orchestration/messages/message-payload.ts:8-13).";

/**
 * Which `orchestration send` calls are only a message. Everything else it can do (interrupt a
 * turn, settle a Dispatch, name a sender, move a file, reach another machine) is `write`.
 */
const SEND_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "to",
      reason:
        "Plain only as one terminal handle, which Orca resolves to that terminal's own, bound Run or active Dispatch mailbox (recipient-owner-selection.ts:5-74; dispatch-lookup.ts:81), never a bot (bot-recipient.ts:110). If a working worker reports before reading the mail, Orca starts that worker's follow-up to read it (settled-worker-follow-through.ts:73-121): the same worker and worktree, in its open terminal or else a new one that resumes its conversation or starts the same agent afresh (worker-follow-up-choice.ts:65-149); the caller chooses none of it. dispatch:<id> starts a finished worker's follow-up at send time (send-dispatch-target.ts:37); bot: goes to a bot.",
      plainValue: "terminal-handle",
    },
    {
      name: "subject",
      reason: "The subject line of the caller's message (send-params.ts:29).",
    },
    {
      name: "body",
      reason:
        "The caller's text, always read as text, never as a path (readTextOrFileFlag, src/cli/arguments/command-body-input.ts:64).",
    },
    {
      name: "priority",
      reason:
        "Only labels the message [HIGH] or [URGENT] and keeps it out of status coalescing (message-formatting.ts:148; structured-mail-coalesce.ts:15).",
    },
    {
      name: "delivery",
      reason:
        "queue, the default, or immediate, which refuses busy, held or settled workers instead of waiting or starting a follow-up: it only narrows a send (orchestration-send-spec.ts:27; send-params.ts:63).",
    },
    {
      name: "retry-request",
      reason:
        "The idempotency key: a rerun replays the earlier send's receipt and never sends twice (send-methods.ts:55).",
    },
  ],
  otherFlags: [
    {
      name: "interrupt",
      reason:
        "Stops a busy worker's current turn (orchestration-send-spec.ts:26; worker-turn-interrupt.ts:71).",
    },
    {
      name: "type",
      reason:
        "Lifecycle types such as worker_done settle a Dispatch and its Task (orchestration-send-spec.ts:22; attempt-task-settlement.ts:38).",
    },
    {
      name: "from",
      reason:
        "Names the sender, which Orca checks only against caller evidence this server never passes (send-methods.ts:47; run-scope.ts); the backend sets it.",
    },
    {
      name: "body-file",
      reason: "Reads a file on the machine running the CLI (command-body-input.ts:69).",
    },
    {
      name: "file",
      reason:
        "With --item, a file the target's runtime reads from its own disk and copies to a bot's computer (orchestration-send-spec.ts:21; send-params.ts:51).",
    },
    {
      name: "item",
      reason:
        "Lands mail in the chat that owns a bot's item, or starts a finished worker's follow-up for that item (orchestration-send-spec.ts:21; send-params.ts:47-49).",
    },
    {
      name: "chat",
      reason:
        "--chat new starts a new chat on a bot (orchestration-send-spec.ts:20; send-params.ts:44-46).",
    },
    {
      name: "for",
      reason:
        "Links the worker to a question the caller took and directs it to answer it (orchestration-send-spec.ts:25; send-params.ts:57-59).",
    },
    {
      name: "thread-id",
      reason:
        "Threads the message under a question, which Orca reads as that question's answer (conversation-ask-answer.ts:30; question-answer-delivery.ts:43).",
    },
    {
      name: "payload",
      reason:
        "Raw structured data the lifecycle types act on, checked against a Dispatch (orchestration-send-spec.ts:29; send-methods.ts:50).",
    },
    { name: "task-id", reason: LIFECYCLE_FIELD_REASON },
    { name: "dispatch-id", reason: LIFECYCLE_FIELD_REASON },
    { name: "outcome", reason: LIFECYCLE_FIELD_REASON },
    { name: "files-modified", reason: LIFECYCLE_FIELD_REASON },
    { name: "report-path", reason: LIFECYCLE_FIELD_REASON },
    { name: "phase", reason: LIFECYCLE_FIELD_REASON },
    {
      name: "dispatch-capability",
      reason:
        "A Dispatch capability token: authority over a Dispatch, not text (src/cli/discovery/command-scoped-flag-help.ts:171).",
    },
    {
      name: "run",
      reason: "Names the Run the sender acts in (send-methods.ts:50).",
    },
    {
      name: "on",
      reason:
        "Mails an agent on another paired server (orchestration-send-spec.ts:31); the backend refuses it.",
    },
    {
      name: "on-client",
      reason:
        "Mails a bot on another paired computer (orchestration-send-spec.ts:32); the backend refuses it.",
    },
    {
      name: "full",
      reason:
        "Changes only the output; the backend sets it itself (src/cli/specs/orchestration-full-record-flag.ts).",
    },
  ],
  otherwise: "write",
};

/** Classification of `orca orchestration`, one row per command path and alias. */
export const ORCHESTRATION_ROWS: readonly ClassificationEntry[] = [
  entry("cli:orchestration approve", "exec", {
    reason:
      "Hidden: allows a worker's permission prompt, so the worker runs the action it asked to run (orchestration.approvalAnswer).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:107; src/cli/orchestration/orchestration-handlers.ts; src/main/runtime/rpc/methods/orchestration/worker/worker-approval-answer.ts:40",
  }),
  entry("cli:orchestration ask", "write", {
    reason:
      "Mails the coordinator a question and, with --wait, consumes the answer from the named terminal's mailbox (orchestration.ask, orchestration.check).",
    source: "src/cli/specs/orchestration.ts:215; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration brief", "write", {
    reason:
      "Prints a dispatch's brief, and a fetch with no caller identity, as every fetch through this server is, stamps the dispatch as fetched: the readiness signal for a carried worker launch (orchestration.brief).",
    source:
      "src/cli/specs/orchestration.ts:209; src/main/runtime/orchestration/workers/launch/dispatch-brief-delivery.ts:216; src/main/runtime/orchestration/db/dispatch-context/dispatch-brief.ts:95",
  }),
  entry("cli:orchestration check", "write", {
    reason:
      "A consuming check marks a terminal's mail handled, and Orca does not check that the caller owns it.",
    source:
      "src/cli/specs/orchestration.ts:55; src/main/runtime/rpc/methods/orchestration/messaging/check-methods.ts:35",
  }),
  entry("cli:orchestration coordinator-start", "exec", {
    reason:
      "Retired at the pin (prints a notice, no effects), but an older installed CLI starts a coordinator that launches agents, as its name, --spec and --max-concurrent describe.",
    source:
      "src/cli/specs/orchestration.ts:238; src/cli/orchestration/dispatches/dispatch-handlers.ts:86",
  }),
  entry("cli:orchestration coordinator-stop", "destructive", {
    reason:
      "Retired at the pin (prints a notice, no effects), but an older installed CLI stops a running coordinator and the work it runs, as its name describes.",
    source:
      "src/cli/specs/orchestration.ts:258; src/cli/orchestration/dispatches/dispatch-handlers.ts:94",
  }),
  entry("cli:orchestration deny", "write", {
    reason:
      "Answers a worker's permission prompt on its behalf with Orca's refuse option and the caller's reason; it decides for another agent, so it is more than a message (orchestration.approvalAnswer).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:122; src/cli/orchestration/orchestration-handlers.ts; src/main/runtime/rpc/methods/orchestration/worker/worker-approval-answer.ts:40",
  }),
  entry("cli:orchestration dispatch", "exec", {
    reason:
      "Dispatches a task to a terminal and, with --inject, types the task's preamble into it (orchestration.dispatch).",
    source: "src/cli/specs/orchestration.ts:171; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration dispatch-show", "read", {
    reason: "Shows a task's dispatch context.",
    source: "src/cli/specs/orchestration.ts:201; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration gate-create", "write", {
    reason: "Creates a decision gate that blocks a task (orchestration.gateCreate).",
    source:
      "src/cli/specs/orchestration-gate-specs.ts:6; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration gate-list", "read", {
    reason: "Lists decision gates (orchestration.gateList reads).",
    source:
      "src/cli/specs/orchestration-gate-specs.ts:22; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration gate-resolve", "write", {
    reason: "Resolves a decision gate, unblocking its task (orchestration.gateResolve writes).",
    source:
      "src/cli/specs/orchestration-gate-specs.ts:14; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration inbox", "read", {
    reason: "Lists mailboxes without marking anything read.",
    source:
      "src/cli/specs/orchestration.ts:103; src/main/runtime/rpc/methods/orchestration/messaging/message-methods.ts:19",
  }),
  entry("cli:orchestration reply", "write", {
    reason:
      "Answers a pending question for the agent it was asked of, as whoever --from names; Orca checks that name only against caller evidence, which this server never passes, so it answers for another agent (orchestration.reply).",
    source:
      "src/cli/specs/orchestration.ts:91; src/main/runtime/rpc/methods/orchestration/messaging/reply-method.ts:70; src/main/runtime/rpc/methods/orchestration/messaging/reply-access.ts:28; src/main/runtime/rpc/methods/orchestration/runs/run-scope.ts",
  }),
  entry("cli:orchestration request-show", "read", {
    reason:
      "Says whether an earlier mutation request took effect (orchestration.requestShow reads).",
    source: "src/cli/specs/orchestration.ts:189; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration reset", "destructive", {
    reason:
      "Deletes orchestration messages, tasks or both; Orca marks it destructive (orchestration.reset).",
    source: "src/cli/specs/orchestration.ts:269; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration run", "exec", {
    reason: "Alias of orchestration coordinator-start.",
    source:
      "src/cli/specs/orchestration.ts:238; src/cli/orchestration/dispatches/dispatch-handlers.ts:86 (alias of orchestration coordinator-start)",
  }),
  entry("cli:orchestration run-create", "write", {
    reason:
      "Binds a terminal's pane as a Run coordinator, cancelling its waiters and redirecting its mail.",
    source:
      "src/cli/specs/orchestration.ts:12; src/main/runtime/rpc/methods/orchestration/runs/runs.ts:32",
  }),
  entry("cli:orchestration run-current", "read", {
    reason: "Shows the Run bound to a coordinator (orchestration.runCurrent reads).",
    source: "src/cli/specs/orchestration.ts:35; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration run-list", "read", {
    reason: "Lists Runs (orchestration.runList reads).",
    source: "src/cli/specs/orchestration.ts:42; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration run-show", "read", {
    reason: "Shows one Run (orchestration.runShow reads).",
    source: "src/cli/specs/orchestration.ts:48; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration run-stop", "destructive", {
    reason: "Alias of orchestration coordinator-stop.",
    source:
      "src/cli/specs/orchestration.ts:258; src/cli/orchestration/dispatches/dispatch-handlers.ts:94 (alias of orchestration coordinator-stop)",
  }),
  entry("cli:orchestration run-use", "write", {
    reason:
      "Binds a terminal as a Run's coordinator again, taking over its mail (orchestration.runUse).",
    source: "src/cli/specs/orchestration.ts:24; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration send", "message", {
    reason:
      "Stores mail for an existing agent and types only Orca's fixed pointer line, never the caller's text; only the plain flags keep it a message.",
    source:
      "src/cli/specs/orchestration-send-spec.ts:7; src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts:227; src/main/runtime/rpc/methods/orchestration/messaging/send-params.ts; src/main/runtime/rpc/methods/orchestration/messaging/send-methods.ts:45",
    argumentRule: SEND_RULE,
  }),
  entry("cli:orchestration task-create", "write", {
    reason: "Creates an orchestration task (orchestration.taskCreate).",
    source: "src/cli/specs/orchestration.ts:115; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration task-list", "read", {
    reason: "Lists orchestration tasks (orchestration.taskList reads).",
    source: "src/cli/specs/orchestration.ts:134; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration task-update", "write", {
    reason: "Changes a task's status or note (orchestration.taskUpdate).",
    source: "src/cli/specs/orchestration.ts:145; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-abandon", "destructive", {
    reason:
      "Fences a worker's Dispatch for good and withdraws its queued mail; neither can be undone (orchestration.workerAbandon).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:135; src/cli/orchestration/orchestration-handlers.ts; src/main/runtime/rpc/methods/orchestration/worker/worker-control.ts:132",
  }),
  entry("cli:orchestration worker-keep-open", "write", {
    reason:
      "Records that a worker's terminal stays open after it finishes (orchestration.workerRetain).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:160; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-list", "read", {
    reason: "Lists supervised workers and their terminal state (orchestration.workerList reads).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:183; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-read", "read", {
    reason: "Reads bounded output of one worker (orchestration.workerRead reads).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:78; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-release", "destructive", {
    reason:
      "Closes a settled worker's terminals; Orca marks it destructive (orchestration.workerRelease).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:143; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-retain", "write", {
    reason: "Hidden old name of worker-keep-open.",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:175; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-show", "read", {
    reason: "Shows one worker Dispatch (orchestration.workerShow reads).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:68; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-start", "exec", {
    reason:
      "Starts a supervised agent in a terminal, where it can run commands (orchestration.workerStart).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:6; src/cli/orchestration/orchestration-handlers.ts",
  }),
  entry("cli:orchestration worker-stop", "destructive", {
    reason:
      "Stops a worker's agent terminal and its helpers; Orca marks it destructive (orchestration.workerStop).",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:91; src/cli/orchestration/orchestration-handlers.ts",
  }),
];
