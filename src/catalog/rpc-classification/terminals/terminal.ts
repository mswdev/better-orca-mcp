import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's terminals and the terminal daemon (`terminal`, `terminalDaemon`). */
export const RPC_TERMINAL_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:terminal.ackOutput", "read", {
    reason:
      "Credits output on the caller's own terminal stream; it changes only that stream's flow control.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:144"),
  }),
  entry("rpc:terminal.adoptOrphans", "write", {
    reason: "Places a workspace's orphaned terminals into its layout.",
    source: rpcSource("terminal/terminal-orphan.ts:6"),
  }),
  entry("rpc:terminal.agentId", "read", {
    reason: "Reports the agent session running in a pane.",
    source: rpcSource("terminal/terminal-query-methods.ts:88"),
  }),
  entry("rpc:terminal.agentStatus", "read", {
    reason: "Reports a terminal's agent status.",
    source: rpcSource("terminal/terminal-query-methods.ts:184"),
  }),
  entry("rpc:terminal.clearBuffer", "write", {
    reason: "Clears a terminal's scrollback.",
    source: rpcSource("terminal/terminal-query-methods.ts:211"),
  }),
  entry("rpc:terminal.close", "destructive", {
    reason: "Closes a terminal, ending its process.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:264"),
  }),
  entry("rpc:terminal.closeAll", "destructive", {
    reason: "Closes every terminal in a workspace, ending their processes.",
    source: rpcSource("terminal/terminal-workspace-stop-methods.ts:46"),
  }),
  entry("rpc:terminal.closeTab", "destructive", {
    reason: "Closes a terminal's tab, ending its processes.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:278"),
  }),
  entry("rpc:terminal.create", "exec", {
    reason:
      "Creates a terminal that can run a caller-given command with caller-given environment, or launch an agent.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:44"),
  }),
  entry("rpc:terminal.createAgentSession", "exec", {
    reason: "Starts an agent in a new terminal with a prompt and arguments.",
    source: rpcSource("terminal/agent-session.ts:63"),
  }),
  entry("rpc:terminal.ensureAgentSession", "exec", {
    reason: "Starts an agent session in a terminal unless one is already running.",
    source: rpcSource("terminal/agent-session.ts:51"),
  }),
  entry("rpc:terminal.focus", "write", {
    reason: "Focuses a terminal, and can move the host's window to it.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:229"),
  }),
  entry("rpc:terminal.getAutoRestoreFit", "read", {
    reason: "Reads how long a phone-fitted terminal waits before it fits the desktop again.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:126"),
  }),
  entry("rpc:terminal.getDisplayMode", "read", {
    reason: "Reads a terminal's display mode.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:55"),
  }),
  entry("rpc:terminal.inferCodexQuestionSkip", "write", {
    reason: "Records that a Codex question in a terminal was answered.",
    source: rpcSource("terminal/terminal-codex-question-skip-method.ts:9"),
  }),
  entry("rpc:terminal.inspectProcess", "read", {
    reason: "Reports a terminal's process and, if asked, its child processes.",
    source: rpcSource("terminal/terminal-query-methods.ts:155"),
  }),
  entry("rpc:terminal.isRunningAgent", "read", {
    reason: "Reports whether a terminal runs an agent.",
    source: rpcSource("terminal/terminal-query-methods.ts:175"),
  }),
  entry("rpc:terminal.list", "write", {
    reason:
      "Lists terminals; with placeUnshownLiveTerminals it first places a workspace's unshown terminals in the layout.",
    source: rpcSource("terminal/terminal-query-methods.ts:31"),
  }),
  entry("rpc:terminal.multiplex", "exec", {
    reason:
      "Streams output for many terminals over one connection; subscribing changes nothing itself, but its frames type input into those terminals.",
    source: rpcSource("terminal/terminal-multiplex-method.ts:22"),
  }),
  entry("rpc:terminal.openInputSession", "write", {
    reason: "Opens an ordered input session for a terminal; sending input is separate.",
    source: rpcSource("terminal/terminal-send-input-sequence.ts:34"),
  }),
  entry("rpc:terminal.read", "read", {
    reason: "Reads a terminal's output.",
    source: rpcSource("terminal/terminal-query-methods.ts:142"),
  }),
  entry("rpc:terminal.readKittyFile", "exec", {
    reason:
      "Returns the raw bytes of any caller-named regular file in the terminal's workspace or the host's temporary folders, in windows of at most 2 MiB, as reading it with a shell would.",
    source: rpcSource(
      "terminal/terminal-query-methods.ts:229",
      "src/main/runtime/terminal/output/terminal-kitty-file-read.ts:37",
    ),
  }),
  entry("rpc:terminal.recoverPane", "exec", {
    reason: "Replaces a pane whose terminal was lost with a new terminal.",
    source: rpcSource("terminal/terminal-query-methods.ts:110"),
  }),
  entry("rpc:terminal.rename", "write", {
    reason: "Renames a terminal.",
    source: rpcSource("terminal/terminal-query-methods.ts:193"),
  }),
  entry("rpc:terminal.resetInputModes", "write", {
    reason: "Resets a terminal's input modes.",
    source: rpcSource("terminal/terminal-query-methods.ts:220"),
  }),
  entry("rpc:terminal.resizeForClient", "write", {
    reason: "Resizes a terminal's PTY for a client.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:204"),
  }),
  entry("rpc:terminal.resolveActive", "read", {
    reason: "Resolves a workspace's active terminal.",
    source: rpcSource("terminal/terminal-query-methods.ts:66"),
  }),
  entry("rpc:terminal.resolveIdentity", "read", {
    reason: "Resolves a terminal handle's identity.",
    source: rpcSource("terminal/terminal-query-methods.ts:133"),
  }),
  entry("rpc:terminal.resolvePane", "read", {
    reason: "Resolves a pane to its terminal.",
    source: rpcSource("terminal/terminal-query-methods.ts:78"),
  }),
  entry("rpc:terminal.restoreFit", "write", {
    reason: "Resizes a phone-fitted terminal back to the desktop.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:41"),
  }),
  entry("rpc:terminal.reveal", "write", {
    reason: "Moves the host's window to a terminal pane; callers on the host only.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:242"),
  }),
  entry("rpc:terminal.send", "exec", {
    reason: "Types text, keys or an interrupt into a terminal.",
    source: rpcSource("terminal/terminal-send-method.ts:49"),
  }),
  entry("rpc:terminal.setAutoRestoreFit", "write", {
    reason: "Sets the host-wide delay before a phone-fitted terminal fits the desktop again.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:135"),
  }),
  entry("rpc:terminal.setDisplayMode", "write", {
    reason: "Sets a terminal's display mode and viewport.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:17"),
  }),
  entry("rpc:terminal.setPaneTitle", "write", {
    reason: "Sets a pane's title.",
    source: rpcSource("terminal/terminal-query-methods.ts:202"),
  }),
  entry("rpc:terminal.setViewerColors", "write", {
    reason: "Sets the host-wide default colours terminals report to programs.",
    source: rpcSource("terminal/terminal-viewer-colors-method.ts:12"),
  }),
  entry("rpc:terminal.show", "read", {
    reason: "Shows a terminal.",
    source: rpcSource("terminal/terminal-query-methods.ts:123"),
  }),
  entry("rpc:terminal.sleep", "destructive", {
    reason: "Puts a workspace's terminals to sleep, ending their processes.",
    source: rpcSource("terminal/terminal-workspace-stop-methods.ts:67"),
  }),
  entry("rpc:terminal.split", "exec", {
    reason: "Splits a terminal, starting a new one that can run a caller-given command.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:160"),
  }),
  entry("rpc:terminal.stop", "destructive", {
    reason: "Stops every terminal in a workspace, ending their processes.",
    source: rpcSource("terminal/terminal-workspace-stop-methods.ts:36"),
  }),
  entry("rpc:terminal.stopExact", "destructive", {
    reason: "Stops named terminals in a workspace, ending their processes.",
    source: rpcSource("terminal/terminal-workspace-stop-methods.ts:88"),
  }),
  entry("rpc:terminal.subscribe", "exec", {
    reason:
      "Streams a terminal's output; subscribing records workspace use, and its frames type input into the terminal.",
    source: rpcSource("terminal/terminal-subscribe-method.ts:17"),
  }),
  entry("rpc:terminal.subscribeClaudeAgentViews", "read", {
    reason: "Streams Claude agent views; subscribing changes nothing.",
    source: rpcSource("terminal/terminal-claude-agent-view-method.ts:18"),
  }),
  entry("rpc:terminal.unsubscribe", "write", {
    reason:
      "Ends a terminal subscription by id. Orca checks the owner only when the call has a connection id: the local socket has none, so any registration in the runtime's subscription registry can be ended, as with files.unwatch. On a paired target every client of this server shares one connection.",
    source: rpcSource(
      "terminal/terminal-viewport-methods.ts:95-124",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:51-63",
      "src/main/runtime/client/runtime-subscription-registry.ts:90-107",
    ),
  }),
  entry("rpc:terminal.updateViewport", "write", {
    reason: "Updates a terminal's viewport for a client.",
    source: rpcSource("terminal/terminal-viewport-methods.ts:67"),
  }),
  entry("rpc:terminal.viewClaudeAgent", "write", {
    reason:
      "Types a fixed Claude Code view shortcut into an agent's terminal; the caller supplies no text.",
    source: rpcSource("terminal/terminal-claude-agent-view-method.ts:36"),
  }),
  entry("rpc:terminal.wait", "read", {
    reason: "Waits for a terminal condition such as exit or output.",
    source: rpcSource("terminal/terminal-lifecycle-methods.ts:32"),
  }),
  entry("rpc:terminalDaemon.limit", "read", {
    reason: "Reads the terminal daemon's terminal limit.",
    source: rpcSource("terminal/terminal-daemon.ts:11"),
  }),
  entry("rpc:terminalDaemon.restartSevered", "destructive", {
    reason:
      "Restarts a terminal daemon whose program files are gone, killing the live terminal sessions it holds.",
    source: rpcSource(
      "terminal/terminal-daemon.ts:39",
      "src/main/daemon/providers/lifecycle/daemon-severed-restart.ts:83",
      "src/main/daemon/launch/daemon-protocol-cleanup.ts:15",
    ),
  }),
  entry("rpc:terminalDaemon.setLimit", "admin", {
    reason: "Sets the terminal daemon's terminal limit.",
    source: rpcSource("terminal/terminal-daemon.ts:18"),
  }),
  entry("rpc:terminalDaemon.severedStatus", "read", {
    reason: "Reports whether the terminal daemon is severed and alive.",
    source: rpcSource("terminal/terminal-daemon.ts:25"),
  }),
];
