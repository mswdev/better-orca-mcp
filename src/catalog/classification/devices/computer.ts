import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `computer capabilities` takes no flags of its own; any flag a later Orca adds is not trusted. */
const COMPUTER_CAPABILITIES_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

/** `computer list-apps` takes no flags of its own; any flag a later Orca adds is not trusted. */
const COMPUTER_LIST_APPS_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

/** `--app` on a computer read: which running app is observed. */
const APP_REASON =
  "The running app to observe, by name or bundle id (src/cli/computer/computer-command-target.ts:18; src/cli/computer/computer.ts:92).";

/** Which `computer list-windows` calls only read: which app. */
const COMPUTER_LIST_WINDOWS_RULE: ArgumentRule = {
  plainFlags: [{ name: "app", reason: APP_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `computer wait` calls only poll reads: which app and window, what to wait for, how long. */
const COMPUTER_WAIT_RULE: ArgumentRule = {
  plainFlags: [
    { name: "app", reason: APP_REASON },
    {
      name: "enabled",
      reason:
        "Waits until an element with this text is enabled, polling getAppState without a screenshot (src/cli/computer/computer-wait-command.ts:50-53; src/cli/computer/computer-wait.ts:55-61).",
    },
    {
      name: "session",
      reason:
        "Names the computer-use session the snapshots are kept under, only a key for the tree-diff baseline (src/cli/computer/computer-command-target.ts:19-28; src/main/computer/computer-snapshot-tree-diff.ts:153-160).",
    },
    {
      name: "text",
      reason:
        "Waits until the app shows this text, polling getAppState without a screenshot (src/cli/computer/computer-wait-command.ts:50-53; src/cli/computer/computer-wait.ts:55-61).",
    },
    {
      name: "timeout",
      reason:
        "How long to wait, capped by the CLI (src/cli/computer/computer-wait-command.ts:63-73).",
    },
    {
      name: "window-id",
      reason:
        "Which of the app's windows to observe (src/cli/computer/computer-action-flags.ts:25-35).",
    },
    {
      name: "window-index",
      reason:
        "Which of the app's windows to observe (src/cli/computer/computer-action-flags.ts:25-35).",
    },
    {
      name: "window-title",
      reason:
        "Waits until a window has this title, polling listWindows (src/cli/computer/computer-wait-command.ts:27-37; src/cli/computer/computer-wait.ts:78-90).",
    },
    {
      name: "worktree",
      reason:
        "Names the workspace the snapshots are kept under, resolved by reads only (src/cli/workspace-selection/workspace-selector.ts:130-145).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca computer`, one row per command path and alias. */
export const COMPUTER_ROWS: readonly ClassificationEntry[] = [
  entry("cli:computer capabilities", "read", {
    reason: "Shows the computer-use provider's capabilities (computer.capabilities).",
    source: "src/cli/specs/computer.ts:23; src/cli/computer/computer.ts",
    argumentRule: COMPUTER_CAPABILITIES_RULE,
  }),
  entry("cli:computer click", "exec", {
    reason: "Clicks in an app on the desktop (computer.click).",
    source: "src/cli/specs/computer.ts:85; src/cli/computer/computer.ts",
  }),
  entry("cli:computer drag", "exec", {
    reason: "Drags in an app on the desktop (computer.drag).",
    source: "src/cli/specs/computer.ts:114; src/cli/computer/computer.ts",
  }),
  entry("cli:computer get-app-state", "exec", {
    reason:
      "Captures an app's accessibility tree and screenshot; --restore-window restores a minimised window, which drives the desktop (computer.getAppState).",
    source: "src/cli/specs/computer.ts:59; src/cli/computer/computer.ts",
  }),
  entry("cli:computer hotkey", "exec", {
    reason: "Presses a key combination in an app (computer.hotkey).",
    source: "src/cli/specs/computer.ts:143; src/cli/computer/computer.ts",
  }),
  entry("cli:computer launch-app", "exec", {
    reason: "Starts an app on the desktop (computer.launchApp).",
    source: "src/cli/specs/computer.ts:41; src/cli/computer/computer.ts",
  }),
  entry("cli:computer list-apps", "read", {
    reason: "Lists running apps (computer.listApps).",
    source: "src/cli/specs/computer.ts:29; src/cli/computer/computer.ts",
    argumentRule: COMPUTER_LIST_APPS_RULE,
  }),
  entry("cli:computer list-windows", "read", {
    reason: "Lists an app's windows (computer.listWindows).",
    source: "src/cli/specs/computer.ts:53; src/cli/computer/computer.ts",
    argumentRule: COMPUTER_LIST_WINDOWS_RULE,
  }),
  entry("cli:computer paste-text", "exec", {
    reason: "Pastes caller text into an app (computer.pasteText).",
    source: "src/cli/specs/computer.ts:150; src/cli/computer/computer.ts",
  }),
  entry("cli:computer perform-secondary-action", "exec", {
    reason: "Performs an accessibility action in an app (computer.performSecondaryAction).",
    source: "src/cli/specs/computer.ts:100; src/cli/computer/computer.ts",
  }),
  entry("cli:computer permissions", "admin", {
    reason:
      "Opens the host's computer-use permission setup, an operating system privacy setting (computer.permissions).",
    source: "src/cli/specs/computer.ts:35; src/cli/computer/computer.ts",
  }),
  entry("cli:computer press-key", "exec", {
    reason: "Presses a key in an app (computer.pressKey).",
    source: "src/cli/specs/computer.ts:136; src/cli/computer/computer.ts",
  }),
  entry("cli:computer scroll", "exec", {
    reason: "Scrolls in an app (computer.scroll).",
    source: "src/cli/specs/computer.ts:107; src/cli/computer/computer.ts",
  }),
  entry("cli:computer set-value", "exec", {
    reason: "Sets an app element's value (computer.setValue).",
    source: "src/cli/specs/computer.ts:157; src/cli/computer/computer.ts",
  }),
  entry("cli:computer type-text", "exec", {
    reason: "Types caller text into an app (computer.typeText).",
    source: "src/cli/specs/computer.ts:129; src/cli/computer/computer.ts",
  }),
  entry("cli:computer wait", "read", {
    reason:
      "Waits for an app to show text or a window; acts on nothing (computer.getAppState, computer.listWindows).",
    source: "src/cli/specs/computer.ts:66; src/cli/computer/computer.ts",
    argumentRule: COMPUTER_WAIT_RULE,
  }),
];
