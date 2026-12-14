import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of browser navigation, one row per command path and alias. */
export const NAVIGATION_ROWS: readonly ClassificationEntry[] = [
  entry("cli:back", "exec", {
    reason: "Navigates the tab back in history; drives the browser (browser.back).",
    source: "src/cli/specs/browser-basic.ts:104; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:forward", "exec", {
    reason: "Navigates the tab forward in history; drives the browser (browser.forward).",
    source: "src/cli/specs/browser-advanced.ts:121; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:goto", "exec", {
    reason: "Navigates the tab to a caller-chosen URL; drives the browser (browser.goto).",
    source: "src/cli/specs/browser-basic.ts:98; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:open-url", "exec", {
    reason: "Opens a caller-chosen URL in the hosting client's browser (browser.openUrl).",
    source: "src/cli/specs/browser-basic.ts:23; src/cli/browser/browser-tab.ts",
  }),
  entry("cli:reload", "exec", {
    reason: "Reloads the active tab; drives the browser (browser.reload).",
    source: "src/cli/specs/browser-basic.ts:110; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:wait", "exec", {
    reason:
      "Waits on the page; --fn evaluates caller JavaScript in it (browser.wait), which can read and clear the page's stored tokens; code the caller writes is exec.",
    source: "src/cli/specs/browser-basic.ts:122; src/cli/browser/browser-nav.ts",
  }),
];
