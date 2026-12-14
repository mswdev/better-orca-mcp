import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's orchestration: runs, tasks, dispatches, workers, gates, mail between agents and between paired computers (`orchestration`). */
export const RPC_ORCHESTRATION_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:orchestration.approvalAnswer", "exec", {
    reason:
      "Answers a worker's approval prompt; approving lets the worker run what it asked to. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/worker/worker-approval-answer.ts:40"),
  }),
  entry("rpc:orchestration.ask", "write", {
    reason:
      "Asks a party a question and can wait for the answer; it also resumes an earlier ask. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/messaging/ask-methods.ts:28"),
  }),
  entry("rpc:orchestration.brief", "write", {
    reason:
      "Reads a dispatch's brief and records that it was fetched, though Orca marks the method as a read.",
    source: rpcSource(
      "orchestration/runs/dispatch-brief-method.ts:10",
      "orchestration/runs/dispatch-brief-method.ts:38",
    ),
  }),
  entry("rpc:orchestration.callerShow", "read", {
    reason: "Shows which orchestration party the caller is.",
    source: rpcSource("orchestration/caller-show.ts:70"),
  }),
  entry("rpc:orchestration.check", "write", {
    reason:
      "Reads the caller's mail and acknowledges or marks it read. `terminal` and `terminalPaneKey` can name any terminal and pane, whose mail the call then reads and marks read; marked mail stays in the store, so this stays write.",
    source: rpcSource("orchestration/messaging/check-methods.ts:36"),
  }),
  entry("rpc:orchestration.dispatch", "exec", {
    reason:
      "Dispatches a task to a terminal or agent, injecting its preamble as input. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/runs/dispatch-methods.ts:37"),
  }),
  entry("rpc:orchestration.dispatchShow", "read", {
    reason:
      "Shows a task's dispatch and, with preamble, regenerates its preamble. `from` can name any party; it only names the coordinator in a preview of a task not yet dispatched.",
    source: rpcSource("orchestration/runs/dispatch-methods.ts:255"),
  }),
  entry("rpc:orchestration.federationAck", "write", {
    reason:
      "Acknowledges relayed items and settles worker lifecycles for the home that holds the dispatch.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-relay.ts:46"),
  }),
  entry("rpc:orchestration.federationAttachStart", "exec", {
    reason: "Starts a worker here for a paired home Orca: workspace, setup and agent launch.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation.ts:40"),
  }),
  entry("rpc:orchestration.federationFleetSnapshot", "read", {
    reason: "Reports the liveness of the calling home's workers here.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:27"),
  }),
  entry("rpc:orchestration.federationImport", "write", {
    reason: "Imports the calling home's mail for a worker here.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-relay.ts:114"),
  }),
  entry("rpc:orchestration.federationPull", "read", {
    reason: "Lists relay items waiting for the calling home; acknowledging them is separate.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-relay.ts:21"),
  }),
  entry("rpc:orchestration.federationRead", "read", {
    reason: "Reads a worker's terminal for the home that holds the dispatch.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:136"),
  }),
  entry("rpc:orchestration.federationReadOutput", "read", {
    reason: "Reads a worker's stored or live output for the home that holds the dispatch.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:162"),
  }),
  entry("rpc:orchestration.federationRelease", "destructive", {
    reason: "Releases a worker attachment here, closing its terminal.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:70"),
  }),
  entry("rpc:orchestration.federationRetain", "write", {
    reason: "Keeps a worker's terminal open here for the calling home.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:86"),
  }),
  entry("rpc:orchestration.federationShow", "read", {
    reason: "Shows a worker attachment's state for the home that holds it.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:100"),
  }),
  entry("rpc:orchestration.federationStop", "destructive", {
    reason: "Stops a worker here and the helpers it started, ending their processes.",
    source: rpcSource("src/main/runtime/orchestration/legacy-remote/federation-control.ts:248"),
  }),
  entry("rpc:orchestration.gateCreate", "write", {
    reason:
      "Creates a decision gate on a task. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/gates/gates.ts:86"),
  }),
  entry("rpc:orchestration.gateList", "read", {
    reason:
      "Lists a run's decision gates. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/gates/gates.ts:130"),
  }),
  entry("rpc:orchestration.gateResolve", "write", {
    reason: "Resolves a decision gate. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/gates/gates.ts:108"),
  }),
  entry("rpc:orchestration.inbox", "read", {
    reason: "Lists a party's or a run's mail without marking it read.",
    source: rpcSource("orchestration/messaging/message-methods.ts:20"),
  }),
  entry("rpc:orchestration.partyLocation", "read", {
    reason: "Finds where a party or a message's sender lives.",
    source: rpcSource("orchestration/caller-show.ts:115"),
  }),
  entry("rpc:orchestration.partyOpen", "exec", {
    reason:
      "Finds a party and, for a worker whose terminal Orca closed, resumes its conversation in a new terminal.",
    source: rpcSource("orchestration/caller-show.ts:125"),
  }),
  entry("rpc:orchestration.peerMailAck", "write", {
    reason: "Settles the asks and replies a paired computer took from this Orca.",
    source: rpcSource("orchestration/federation/peer-mail-methods.ts:255"),
  }),
  entry("rpc:orchestration.peerMailDeliver", "write", {
    reason: "Delivers mail from a paired computer to a party here.",
    source: rpcSource("orchestration/federation/peer-mail-methods.ts:83"),
  }),
  entry("rpc:orchestration.peerMailPull", "destructive", {
    reason:
      "Takes the mail waiting for the calling paired computer and can start listening for its asks; `previousPairing` can name any pairing, whose queued mail for the same installation the runtime then drops.",
    source: rpcSource(
      "orchestration/federation/peer-mail-methods.ts:180",
      "src/main/runtime/orchestration/federation/client-asks/client-ask-queue.ts:67",
    ),
  }),
  entry("rpc:orchestration.peerMailReturn", "write", {
    reason: "Returns undelivered mail to this Orca from a paired computer.",
    source: rpcSource("orchestration/federation/peer-mail-return-method.ts:13"),
  }),
  entry("rpc:orchestration.peerRunCancel", "destructive", {
    reason: "Closes the run a paired coordinator reset and stops each of its live workers here.",
    source: rpcSource("orchestration/federation/peer-run-methods.ts:14"),
  }),
  entry("rpc:orchestration.reply", "write", {
    reason:
      "Replies to a message, here or, with on, on a paired server. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/messaging/reply-method.ts:45"),
  }),
  entry("rpc:orchestration.requestShow", "write", {
    reason:
      "Shows a durable request's receipt; with on it reads it on a paired server, reaching another machine.",
    source: rpcSource("orchestration/runs/mutation-request-show.ts:10"),
  }),
  entry("rpc:orchestration.reset", "destructive", {
    reason: "Removes tasks, messages or all orchestration state.",
    source: rpcSource("orchestration/runs/reset-methods.ts:9"),
  }),
  entry("rpc:orchestration.run", "exec", {
    reason:
      "Starts a coordinator that creates and dispatches tasks from a spec. `from` can name any party, and the run starts as that coordinator.",
    source: rpcSource("orchestration/gates/gates.ts:20"),
  }),
  entry("rpc:orchestration.runCreate", "write", {
    reason:
      "Creates a run bound to the caller. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/runs/runs.ts:52"),
  }),
  entry("rpc:orchestration.runCurrent", "read", {
    reason:
      "Shows the caller's current run. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/runs/runs.ts:136"),
  }),
  entry("rpc:orchestration.runList", "read", {
    reason: "Lists runs.",
    source: rpcSource("orchestration/runs/runs.ts:158"),
  }),
  entry("rpc:orchestration.runShow", "read", {
    reason:
      "Shows a run and its removed work. `from` can name any caller; the handler does not use it.",
    source: rpcSource("orchestration/runs/runs.ts:169"),
  }),
  entry("rpc:orchestration.runStop", "destructive", {
    reason: "Stops the active coordinator run.",
    source: rpcSource("orchestration/gates/gates.ts:64"),
  }),
  entry("rpc:orchestration.runUse", "write", {
    reason:
      "Binds the caller to a run, optionally taking over a legacy coordinator. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/runs/runs.ts:68"),
  }),
  entry("rpc:orchestration.send", "write", {
    reason:
      "Sends mail to a party, can interrupt its turn, and with on or onClient reaches a paired server or computer. `from` and `senderPaneKey` can name any party and pane, and the call acts as that party.",
    source: rpcSource("orchestration/messaging/send-methods.ts:44"),
  }),
  entry("rpc:orchestration.sessionAddress", "read", {
    reason: "Resolves a chat's Orca session address.",
    source: rpcSource("orchestration/caller-show.ts:96"),
  }),
  entry("rpc:orchestration.sessionWorkers", "read", {
    reason: "Lists the workers a chat started.",
    source: rpcSource("orchestration/worker/session-workers-method.ts:54"),
  }),
  entry("rpc:orchestration.taskCreate", "write", {
    reason:
      "Creates a task in a run. `callerTerminalHandle` can name any coordinator, and the call acts on its run.",
    source: rpcSource("orchestration/messaging/message-methods.ts:53"),
  }),
  entry("rpc:orchestration.taskList", "read", {
    reason:
      "Lists a run's tasks. `callerTerminalHandle` can name any coordinator, and the call acts on its run.",
    source: rpcSource("orchestration/messaging/message-methods.ts:97"),
  }),
  entry("rpc:orchestration.taskUpdate", "write", {
    reason:
      "Updates a task's status, result or note. `callerTerminalHandle` and `senderPaneKey` can name any coordinator and pane, and the call acts on its run.",
    source: rpcSource("orchestration/messaging/message-methods.ts:133"),
  }),
  entry("rpc:orchestration.workerAbandon", "destructive", {
    reason: "Abandons a worker dispatch for good.",
    source: rpcSource("orchestration/worker/worker-control.ts:132"),
  }),
  entry("rpc:orchestration.workerApprovalsSubscribe", "read", {
    reason: "Streams a party's pending worker approvals; subscribing changes nothing.",
    source: rpcSource("orchestration/crew-methods.ts:85"),
  }),
  entry("rpc:orchestration.workerApprovalsUnsubscribe", "write", {
    reason:
      "Ends the approvals stream the caller's connection opened under the request id `subscriptionId`. Orca releases only a stream registered to that connection and request; a call with no connection id, as on the local socket, ends nothing.",
    source: rpcSource(
      "orchestration/crew-methods.ts:99",
      "src/main/runtime/client/runtime-subscription-registry.ts:78-87",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:51-63",
    ),
  }),
  entry("rpc:orchestration.workerAutoClose", "read", {
    reason: "Reports whether a worker's pane closes on its own.",
    source: rpcSource("orchestration/worker/worker-keep-open.ts:20"),
  }),
  entry("rpc:orchestration.workerChatTouch", "write", {
    reason:
      "Retired at the pin (records nothing); its name records that a worker's chat was viewed, which an older runtime still does.",
    source: rpcSource("orchestration/worker/worker-keep-open.ts:75"),
  }),
  entry("rpc:orchestration.workerDockAcknowledge", "write", {
    reason: "Acknowledges worker dock results; owner only.",
    source: rpcSource("orchestration/worker-dock-methods.ts:75"),
  }),
  entry("rpc:orchestration.workerDockRead", "write", {
    reason: "Reads a party's worker dock, refreshing its stored activity first.",
    source: rpcSource("orchestration/worker-dock-methods.ts:47"),
  }),
  entry("rpc:orchestration.workerDockResult", "read", {
    reason: "Reads one worker's dock result.",
    source: rpcSource("orchestration/worker-dock-methods.ts:86"),
  }),
  entry("rpc:orchestration.workerDockStop", "destructive", {
    reason: "Stops a worker from the dock, ending its process; owner only.",
    source: rpcSource("orchestration/worker-dock-methods.ts:95"),
  }),
  entry("rpc:orchestration.workerDockSubscribe", "read", {
    reason: "Streams a party's worker dock; subscribing changes nothing.",
    source: rpcSource("orchestration/worker-dock-methods.ts:127"),
  }),
  entry("rpc:orchestration.workerKeepOpen", "write", {
    reason: "Sets whether a worker's pane stays open after it finishes.",
    source: rpcSource("orchestration/worker/worker-keep-open.ts:38"),
  }),
  entry("rpc:orchestration.workerList", "write", {
    reason:
      "Lists workers; with on or includeRemote it reads paired servers' workers, reaching another machine, and with terminalState it keeps a paging snapshot in a small shared store, which can push out another caller's.",
    source: rpcSource(
      "orchestration/worker/worker-list-method.ts:36",
      "src/main/runtime/rpc/methods/orchestration/worker/worker-list-method.ts:131",
      "src/main/runtime/rpc/methods/orchestration/worker/fleet/worker-list-snapshot-store.ts:27",
    ),
  }),
  entry("rpc:orchestration.workerRead", "read", {
    reason: "Reads a worker's terminal output.",
    source: rpcSource("orchestration/worker/worker-control.ts:91"),
  }),
  entry("rpc:orchestration.workerRelease", "destructive", {
    reason: "Releases a worker, closing its terminal; for a remote worker, on its server.",
    source: rpcSource("orchestration/worker/worker-release.ts:31"),
  }),
  entry("rpc:orchestration.workerRetain", "write", {
    reason: "Keeps a worker's terminal open.",
    source: rpcSource("orchestration/worker/worker-release.ts:148"),
  }),
  entry("rpc:orchestration.workerShow", "read", {
    reason:
      "Shows one worker Dispatch (orchestration.workerShow reads). It also settles a start or stop that an earlier runtime left behind, as restart recovery does, and only that: the check compares the worker's stamped runtime id with this runtime's own random id, which a caller cannot choose, so a worker of the running runtime is never touched.",
    source: rpcSource(
      "orchestration/worker/worker-control.ts:38,64-75",
      "src/main/runtime/orchestration/workers/turn-stops/awaiting-worker-start-report.ts:126-166",
      "src/main/runtime/orchestration/db/worker-dispatch/restart-cut-worker-start.ts:28",
      "src/main/runtime/construction/runtime-identity-state.ts:90",
      "src/main/runtime/rpc/methods/orchestration/worker/start/local-worker-start-dispatch.ts:134",
      "src/main/runtime/rpc/methods/orchestration/worker/stop/single-worker-stop.ts:51,135",
    ),
  }),
  entry("rpc:orchestration.workerStart", "exec", {
    reason:
      "Starts a worker: a workspace, its setup and an agent, here or with on on a paired server. `from` can name any party, and the call acts as that party.",
    source: rpcSource("orchestration/worker/worker-start-method.ts:42"),
  }),
  entry("rpc:orchestration.workerStop", "destructive", {
    reason: "Stops a worker and the helpers it started, ending their processes.",
    source: rpcSource("orchestration/worker/worker-stop.ts:20"),
  }),
  entry("rpc:orchestration.workerTerminalUserInput", "write", {
    reason:
      "Retired at the pin (records nothing); its name records typing in a worker's terminal, which an older runtime still does.",
    source: rpcSource("orchestration/worker/worker-keep-open.ts:63"),
  }),
  entry("rpc:orchestration.workerTranscript", "read", {
    reason:
      "Reads the transcript a finished worker left on this computer; it never restarts the worker.",
    source: rpcSource("orchestration/worker/worker-transcript.ts:31"),
  }),
];
