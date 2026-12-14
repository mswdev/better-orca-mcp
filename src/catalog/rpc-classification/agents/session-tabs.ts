import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of a worktree's tabs and terminal scrollback: `session`. */
export const RPC_SESSION_TABS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:session.readTerminalScrollback", "read", {
    reason: "Reads a terminal tab's scrollback.",
    source: rpcSource("terminal/session-terminal-scrollback.ts:9"),
  }),
  entry("rpc:session.tabs.activate", "write", {
    reason: "Activates a tab in a worktree's tab list.",
    source: rpcSource("session-tabs/session-tab-mutation-methods.ts:25"),
  }),
  entry("rpc:session.tabs.close", "destructive", {
    reason: "Closes a tab, ending the terminal or agent process in it; force closes a busy one.",
    source: rpcSource("session-tabs/session-tab-close-methods.ts:19"),
  }),
  entry("rpc:session.tabs.closeLifecycle", "destructive", {
    reason: "Closes a tab as part of its lifecycle, ending the process in it.",
    source: rpcSource("session-tabs/session-tab-close-methods.ts:105"),
  }),
  entry("rpc:session.tabs.createTerminal", "exec", {
    reason:
      "Creates a terminal tab that runs a caller-given command, shell, environment, or agent with a prompt.",
    source: rpcSource("session-tabs/session-tab-create-terminal-method.ts:13"),
  }),
  entry("rpc:session.tabs.list", "read", {
    reason:
      "Lists a worktree's tabs; it may first restore the host's saved chat tabs, which starts no agent.",
    source: rpcSource("session-tabs/session-tab-list-method.ts:11"),
  }),
  entry("rpc:session.tabs.listAll", "read", {
    reason: "Lists every worktree's tabs; it may first restore the host's saved chat tabs.",
    source: rpcSource("session-tabs/session-tabs.ts:40"),
  }),
  entry("rpc:session.tabs.move", "write", {
    reason: "Moves or reorders a tab.",
    source: rpcSource("session-tabs/session-tab-mutation-methods.ts:90"),
  }),
  entry("rpc:session.tabs.movePaneToNewTab", "write", {
    reason: "Moves a pane into a new tab.",
    source: rpcSource("session-tabs/session-tab-mutation-methods.ts:157"),
  }),
  entry("rpc:session.tabs.openFile", "write", {
    reason: "Opens a worktree file in a tab.",
    source: rpcSource("session-tabs/session-tab-open-file-method.ts:8"),
  }),
  entry("rpc:session.tabs.reopenClosed", "exec", {
    reason: "Reopens the last closed tab, creating its terminal again.",
    source: rpcSource(
      "session-tabs/session-tab-close-methods.ts:174",
      "src/main/runtime/session-tabs/reopen/closed-tab-reopen-runtime.ts:86",
    ),
  }),
  entry("rpc:session.tabs.setTabProps", "write", {
    reason: "Changes a tab's color, pin, view mode or title.",
    source: rpcSource("session-tabs/session-tab-mutation-methods.ts:184"),
  }),
  entry("rpc:session.tabs.subscribe", "read", {
    reason: "Streams a worktree's tab list; subscribing changes nothing.",
    source: rpcSource("session-tabs/session-tabs.ts:54"),
  }),
  entry("rpc:session.tabs.subscribeAll", "read", {
    reason: "Streams every worktree's tab list; subscribing changes nothing.",
    source: rpcSource("session-tabs/session-tabs.ts:273"),
  }),
  entry("rpc:session.tabs.terminalShellChoices", "read", {
    reason: "Lists the shells a worktree's new terminal can use.",
    source: rpcSource("session-tabs/session-tab-shell-choice-methods.ts:7"),
  }),
  entry("rpc:session.tabs.unsubscribe", "write", {
    reason:
      "Ends the calling connection's own tab-list subscription. Through this server every client shares one connection per target, so it can end any client's, and the server's own.",
    source: rpcSource("session-tabs/session-tabs-unsubscribe.ts:8"),
  }),
  entry("rpc:session.tabs.unsubscribeAll", "write", {
    reason:
      "Ends the calling connection's own tab-list subscriptions. Through this server every client shares one connection per target, so it can end any client's, and the server's own.",
    source: rpcSource("session-tabs/session-tabs-unsubscribe.ts:37"),
  }),
  entry("rpc:session.tabs.updatePaneLayout", "write", {
    reason: "Changes a tab's pane layout and titles.",
    source: rpcSource("session-tabs/session-tab-mutation-methods.ts:132"),
  }),
];
