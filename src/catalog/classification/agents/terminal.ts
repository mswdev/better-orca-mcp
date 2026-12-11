import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca terminal` and `orca terminal-daemon`, one row per command path and alias. */
export const TERMINAL_ROWS: readonly ClassificationEntry[] = [
  entry("cli:terminal close", "destructive", {
    reason:
      "Closes a terminal, a tab or every terminal in a workspace, ending their processes; Orca marks it destructive.",
    source: "src/cli/specs/terminal-close.ts:5; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal create", "exec", {
    reason: "Creates a terminal and runs --command in it.",
    source: "src/cli/specs/core.ts:182",
  }),
  entry("cli:terminal focus", "write", {
    reason: "Alias of terminal switch.",
    source: "src/cli/specs/core.ts:203; src/cli/terminals/terminal.ts (alias of terminal switch)",
  }),
  entry("cli:terminal list", "read", {
    reason: "Lists live terminals.",
    source: "src/cli/specs/core.ts:122",
  }),
  entry("cli:terminal read", "read", {
    reason: "Reads bounded terminal output.",
    source: "src/cli/specs/core.ts:138",
  }),
  entry("cli:terminal rename", "write", {
    reason: "Sets a terminal tab's title (terminal.rename).",
    source: "src/cli/specs/core.ts:217; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal send", "exec", {
    reason: "Writes input to a live terminal, which can run any command.",
    source: "src/cli/specs/terminal-send.ts:5",
  }),
  entry("cli:terminal set-pane-title", "write", {
    reason: "Sets one pane's title (terminal.setPaneTitle).",
    source: "src/cli/specs/terminal-set-pane-title.ts:5; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal show", "read", {
    reason: "Shows one terminal's metadata and preview.",
    source: "src/cli/specs/core.ts:132",
  }),
  entry("cli:terminal split", "exec", {
    reason: "Opens a new shell pane and runs --command in it (terminal.split).",
    source: "src/cli/specs/core.ts:229; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal stop", "destructive", {
    reason:
      "Hidden compatibility command that stops a workspace's terminal processes (terminal.stop).",
    source: "src/cli/specs/core.ts:172; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal switch", "write", {
    reason: "Brings a terminal tab into view in Orca (terminal.focus, terminal.reveal).",
    source: "src/cli/specs/core.ts:203; src/cli/terminals/terminal.ts",
  }),
  entry("cli:terminal wait", "read", {
    reason: "Waits for a terminal to exit or go idle; sends no input.",
    source: "src/cli/specs/core.ts:165",
  }),
  entry("cli:terminal-daemon restart", "destructive", {
    reason:
      "Restarts a terminal daemon, ending the sessions it holds; Orca marks it destructive (terminalDaemon.restartSevered).",
    source: "src/cli/specs/terminal-daemon.ts:19; src/cli/diagnostics/diagnostics.ts",
  }),
  entry("cli:terminal-daemon status", "read", {
    reason: "Reports the terminal daemon's state (terminalDaemon.severedStatus).",
    source: "src/cli/specs/terminal-daemon.ts:6; src/cli/diagnostics/diagnostics.ts",
  }),
];
