import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca computer`, one row per command path and alias. */
export const COMPUTER_ROWS: readonly ClassificationEntry[] = [
  entry("cli:computer capabilities", "read", {
    reason: "Shows the computer-use provider's capabilities (computer.capabilities).",
    source: "src/cli/specs/computer.ts:23; src/cli/computer/computer.ts",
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
  }),
  entry("cli:computer list-windows", "read", {
    reason: "Lists an app's windows (computer.listWindows).",
    source: "src/cli/specs/computer.ts:53; src/cli/computer/computer.ts",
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
  }),
];
