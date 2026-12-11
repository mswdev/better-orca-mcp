import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  type RuleFlag,
} from "../../classification-row.js";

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

/** `--window-id` and `--window-index` on a computer action: which window of the app. */
const WINDOW_REASON =
  "Which window of the app gets the key, one or the other (src/cli/computer/computer-action-flags.ts:25-36).";

/** A screenshot flag on a computer action: shapes the screenshot in the answer only. */
const SCREENSHOT_REASON =
  "Shapes the screenshot returned with the answer (src/cli/computer/computer-action-flags.ts:55-70).";

/** The flags of a computer key action, but `--key`, that keep the call `exec`. */
const KEY_ACTION_PLAIN_FLAGS: readonly RuleFlag[] = [
  {
    name: "app",
    reason:
      "The app whose window gets the key, by name or bundle id (src/cli/computer/computer-command-target.ts:18).",
  },
  {
    name: "full-tree",
    reason:
      "Returns the whole accessibility tree instead of a diff (src/cli/computer/computer-action-flags.ts:73-79).",
  },
  {
    name: "no-screenshot",
    reason:
      "Leaves the screenshot out of the answer (src/cli/computer/computer-action-flags.ts:48).",
  },
  {
    name: "restore-window",
    reason:
      "Restores a minimized window before the key is sent (src/cli/computer/computer-action-flags.ts:50).",
  },
  { name: "screenshot-format", reason: SCREENSHOT_REASON },
  { name: "screenshot-max-edge", reason: SCREENSHOT_REASON },
  { name: "screenshot-scale", reason: SCREENSHOT_REASON },
  {
    name: "session",
    reason:
      "Targets an agent's computer-use session instead of a workspace (src/cli/computer/computer-command-target.ts:19-29).",
  },
  { name: "window-id", reason: WINDOW_REASON },
  { name: "window-index", reason: WINDOW_REASON },
  {
    name: "worktree",
    reason:
      "Which workspace's computer-use target, as a selector (src/cli/computer/computer-command-target.ts:20,30-33).",
  },
];

/**
 * `--allow-system-shortcut` lifts Orca's own refusal of shortcuts that quit an app, log out, empty
 * the Trash, power off or end the desktop session, which can lose unsaved work, so a call with it
 * needs `destructive`.
 */
const ALLOW_SYSTEM_SHORTCUT_FLAG: RuleFlag = {
  name: "allow-system-shortcut",
  reason:
    "Lifts Orca's refusal of quit, log out, lock, empty Trash, power off and end-session shortcuts, which can lose unsaved work (src/cli/computer/computer-action-flags.ts:185,200; src/main/computer/action-contracts/computer-blocked-key-combos.ts:39-44,65-68,96-128,166-181).",
};

/** Which `computer hotkey` calls stay `exec`: every call without `--allow-system-shortcut`. */
const COMPUTER_HOTKEY_RULE: ArgumentRule = {
  plainFlags: [
    ...KEY_ACTION_PLAIN_FLAGS,
    {
      name: "key",
      reason:
        "The key combination, checked by the CLI and refused by the host when it is a system shortcut (src/cli/computer/computer-action-flags.ts:189-197; src/main/computer/action-contracts/computer-provider-action-validation.ts:199-206).",
    },
  ],
  otherFlags: [ALLOW_SYSTEM_SHORTCUT_FLAG],
  otherwise: "destructive",
};

/** Which `computer press-key` calls stay `exec`: every call without `--allow-system-shortcut`. */
const COMPUTER_PRESS_KEY_RULE: ArgumentRule = {
  plainFlags: [
    ...KEY_ACTION_PLAIN_FLAGS,
    {
      name: "key",
      reason:
        "The key, checked by the CLI and refused by the host when it is a system shortcut (src/cli/computer/computer-action-flags.ts:174-182; src/main/computer/action-contracts/computer-provider-action-validation.ts:190-197).",
    },
  ],
  otherFlags: [ALLOW_SYSTEM_SHORTCUT_FLAG],
  otherwise: "destructive",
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
    source: "src/cli/specs/computer.ts:143; src/cli/computer/computer.ts:220-233",
    argumentRule: COMPUTER_HOTKEY_RULE,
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
    source: "src/cli/specs/computer.ts:136; src/cli/computer/computer.ts:206-219",
    argumentRule: COMPUTER_PRESS_KEY_RULE,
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
