import {
  TERMINAL_SELECTOR_READS,
  TERMINAL_SELECTOR_SOURCE,
  WORKSPACE_SELECTOR_READS,
  WORKSPACE_SELECTOR_SOURCE,
} from "../../_shared/reason-phrases.js";
import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/**
 * The terminal a read names, or the active one of a workspace. A copied tab reference is resolved
 * by reading the tab inventory; neither starts or wakes anything (a slept agent reads as idle).
 */
const TERMINAL_SELECTOR_REASON =
  "The terminal to read, or the workspace's active one (terminal.resolveActive); a copied tab reference is looked up in session.tabs.listAll (src/cli/terminals/terminal-selector.ts:7-22; src/cli/tab-reference/copied-tab-reference.ts:115).";

/** Which `terminal list` calls only read: a filter, a limit and the output's shape. */
const TERMINAL_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "include-visual-layouts",
      reason: "Adds tab and pane topology to the JSON answer (src/cli/terminals/terminal.ts:81).",
    },
    {
      name: "limit",
      reason: "How many terminals to list (src/cli/terminals/terminal.ts:79).",
    },
    {
      name: "worktree",
      reason:
        "Keeps the terminals of one workspace, resolved by worktree.show (src/cli/terminals/terminal.ts:78; src/cli/workspace-selection/workspace-selector.ts:98).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `terminal read` calls only read: which terminal, which part and in which form. */
const TERMINAL_READ_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "cursor",
      reason:
        "Pages accumulated output from an earlier read's cursor (src/cli/terminals/terminal.ts:94-100).",
    },
    {
      name: "limit",
      reason: "How many lines to return (src/cli/terminals/terminal.ts:114).",
    },
    {
      name: "screen",
      reason:
        "Reads the rendered screen instead of the stream; a slept agent still reads without waking (src/main/runtime/terminal/recovery/resolve-terminal-pane.ts:170-190).",
    },
    { name: "terminal", reason: TERMINAL_SELECTOR_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `terminal show` calls only read: which terminal. */
const TERMINAL_SHOW_RULE: ArgumentRule = {
  plainFlags: [{ name: "terminal", reason: TERMINAL_SELECTOR_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `terminal wait` calls only read: which terminal, for what and for how long. */
const TERMINAL_WAIT_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "for",
      reason:
        "exit or tui-idle, the only conditions the runtime accepts; a slept agent waits as idle without waking (src/shared/rpc-contract/terminal/terminal-handle-params.ts:255; src/main/runtime/terminal/input/terminal-agent-prompt-render.ts:237).",
    },
    { name: "terminal", reason: TERMINAL_SELECTOR_REASON },
    {
      name: "timeout-ms",
      reason: "How long to wait (src/cli/terminals/terminal.ts:128-140).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** `terminal-daemon status` takes no flags of its own; any flag a later Orca adds is not trusted. */
const TERMINAL_DAEMON_STATUS_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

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
    reason: `Lists live terminals (terminal.list), and never asks it to place a workspace's unshown terminals first (placeUnshownLiveTerminals); ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/core.ts:122; src/cli/terminals/terminal.ts:74-86; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: TERMINAL_LIST_RULE,
  }),
  entry("cli:terminal read", "read", {
    reason: `Reads bounded terminal output (terminal.read); ${TERMINAL_SELECTOR_READS}; ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/core.ts:138; src/cli/terminals/terminal.ts:93-125; ${TERMINAL_SELECTOR_SOURCE}; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: TERMINAL_READ_RULE,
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
    reason: `Shows one terminal's metadata and preview (terminal.show); ${TERMINAL_SELECTOR_READS}; ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/core.ts:132; src/cli/terminals/terminal.ts:87-92; ${TERMINAL_SELECTOR_SOURCE}; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: TERMINAL_SHOW_RULE,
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
    reason: `Waits for a terminal to exit or go idle (terminal.wait); sends no input; ${TERMINAL_SELECTOR_READS}; ${WORKSPACE_SELECTOR_READS}.`,
    source: `src/cli/specs/core.ts:165; src/cli/terminals/terminal.ts:127-145; ${TERMINAL_SELECTOR_SOURCE}; ${WORKSPACE_SELECTOR_SOURCE}`,
    argumentRule: TERMINAL_WAIT_RULE,
  }),
  entry("cli:terminal-daemon restart", "destructive", {
    reason:
      "Restarts a terminal daemon, ending the sessions it holds; Orca marks it destructive (terminalDaemon.restartSevered).",
    source: "src/cli/specs/terminal-daemon.ts:19; src/cli/diagnostics/diagnostics.ts",
  }),
  entry("cli:terminal-daemon status", "read", {
    reason: "Reports the terminal daemon's state (terminalDaemon.severedStatus).",
    source: "src/cli/specs/terminal-daemon.ts:6; src/cli/diagnostics/diagnostics.ts",
    argumentRule: TERMINAL_DAEMON_STATUS_RULE,
  }),
];
