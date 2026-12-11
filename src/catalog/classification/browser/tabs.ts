import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--worktree` on a tab listing: a workspace resolved by reads only; listing never wakes a page. */
const TAB_WORKTREE_REASON =
  "Keeps one workspace's tabs, resolved by reads only; tab listing skips page admission, so no page is woken (src/cli/workspace-selection/workspace-selector.ts:130-145; src/main/runtime/browser/commands/browser-commands-without-page-admission.ts).";

/** Which `tab annotations` calls only read a tab's saved notes. */
const TAB_ANNOTATIONS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "page",
      reason:
        "The tab whose notes are read, looked up in the listed tabs without waking it (src/main/runtime/browser/tabs/browser-tab-queries.ts:113-117).",
    },
    { name: "worktree", reason: TAB_WORKTREE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `tab current` calls only read: which workspace. */
const TAB_CURRENT_RULE: ArgumentRule = {
  plainFlags: [{ name: "worktree", reason: TAB_WORKTREE_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `tab list` calls only read: which workspace and whether to show profiles. */
const TAB_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "show-profile",
      reason: "Adds each tab's profile to the printed list (src/cli/browser/browser-tab.ts:46-48).",
    },
    { name: "worktree", reason: TAB_WORKTREE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** `tab profile list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const TAB_PROFILE_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Classification of browser tabs and profiles, one row per command path and alias. */
export const TABS_ROWS: readonly ClassificationEntry[] = [
  entry("cli:tab annotations", "read", {
    reason: "Shows the user's unsent notes on a tab; sends nothing (browser.tabAnnotations).",
    source: "src/cli/specs/browser-basic.ts:230; src/cli/browser/browser-tab.ts",
    argumentRule: TAB_ANNOTATIONS_RULE,
  }),
  entry("cli:tab close", "destructive", {
    reason: "Closes a tab; Orca marks it destructive (browser.tabClose).",
    source: "src/cli/specs/browser-basic.ts:259; src/cli/browser/browser-tab.ts",
  }),
  entry("cli:tab create", "exec", {
    reason: "Opens a tab at a caller-chosen URL (browser.tabCreate).",
    source: "src/cli/specs/browser-basic.ts:248; src/cli/browser/browser-tab.ts",
  }),
  entry("cli:tab current", "read", {
    reason: "Shows the active browser tab (browser.tabCurrent).",
    source: "src/cli/specs/browser-basic.ts:236; src/cli/browser/browser-tab.ts",
    argumentRule: TAB_CURRENT_RULE,
  }),
  entry("cli:tab list", "read", {
    reason: "Lists open browser tabs (browser.tabList).",
    source: "src/cli/specs/browser-basic.ts:215; src/cli/browser/browser-tab.ts",
    argumentRule: TAB_LIST_RULE,
  }),
  entry("cli:tab profile clone", "exec", {
    reason:
      "Opens a copy of a tab in another profile, loading the page there (browser.tabProfileClone).",
    source: "src/cli/specs/browser-tab-profile.ts:44; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile create", "write", {
    reason: "Creates an empty browser session profile (browser.profileCreate).",
    source: "src/cli/specs/browser-tab-profile.ts:13; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile delete", "destructive", {
    reason:
      "Deletes a browser profile and its sessions; Orca marks it destructive (browser.profileDelete).",
    source: "src/cli/specs/browser-tab-profile.ts:19; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile list", "read", {
    reason: "Lists browser session profiles (browser.profileList).",
    source: "src/cli/specs/browser-tab-profile.ts:7; src/cli/browser/browser-profile.ts",
    argumentRule: TAB_PROFILE_LIST_RULE,
  }),
  entry("cli:tab profile set", "exec", {
    reason:
      "Moves a tab to another profile and reloads it with that profile's sessions (browser.tabSetProfile).",
    source: "src/cli/specs/browser-tab-profile.ts:26; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile show", "exec", {
    reason:
      "Shows a tab's profile (browser.tabProfileShow), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-tab-profile.ts:32; src/cli/browser/browser-profile.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:tab profile use-default", "exec", {
    reason: "Moves a tab back to the default profile and reloads it (browser.tabSetProfile).",
    source: "src/cli/specs/browser-tab-profile.ts:38; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab show", "exec", {
    reason:
      "Shows one browser tab (browser.tabShow), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-basic.ts:224; src/cli/browser/browser-tab.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:tab switch", "exec", {
    reason:
      "Switches the active tab, which later page commands act on; drives the browser (browser.tabSwitch).",
    source: "src/cli/specs/browser-basic.ts:242; src/cli/browser/browser-tab.ts",
  }),
];
