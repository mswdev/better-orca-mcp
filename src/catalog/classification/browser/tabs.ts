import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of browser tabs and profiles, one row per command path and alias. */
export const TABS_ROWS: readonly ClassificationEntry[] = [
  entry("cli:tab annotations", "read", {
    reason: "Shows the user's unsent notes on a tab; sends nothing (browser.tabAnnotations).",
    source: "src/cli/specs/browser-basic.ts:230; src/cli/browser/browser-tab.ts",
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
  }),
  entry("cli:tab list", "read", {
    reason: "Lists open browser tabs (browser.tabList).",
    source: "src/cli/specs/browser-basic.ts:215; src/cli/browser/browser-tab.ts",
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
  }),
  entry("cli:tab profile set", "exec", {
    reason:
      "Moves a tab to another profile and reloads it with that profile's sessions (browser.tabSetProfile).",
    source: "src/cli/specs/browser-tab-profile.ts:26; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile show", "read", {
    reason: "Shows a tab's profile (browser.tabProfileShow).",
    source: "src/cli/specs/browser-tab-profile.ts:32; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab profile use-default", "exec", {
    reason: "Moves a tab back to the default profile and reloads it (browser.tabSetProfile).",
    source: "src/cli/specs/browser-tab-profile.ts:38; src/cli/browser/browser-profile.ts",
  }),
  entry("cli:tab show", "read", {
    reason: "Shows one browser tab (browser.tabShow).",
    source: "src/cli/specs/browser-basic.ts:224; src/cli/browser/browser-tab.ts",
  }),
  entry("cli:tab switch", "exec", {
    reason:
      "Switches the active tab, which later page commands act on; drives the browser (browser.tabSwitch).",
    source: "src/cli/specs/browser-basic.ts:242; src/cli/browser/browser-tab.ts",
  }),
];
