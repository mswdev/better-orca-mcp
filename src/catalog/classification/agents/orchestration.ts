import { type ClassificationEntry, entry } from "../../classification-row.js";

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
      "Stores mail for an existing agent and types only Orca's fixed pointer line, never the caller's text.",
    source:
      "src/cli/specs/orchestration-send-spec.ts:7; src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts:227",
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
