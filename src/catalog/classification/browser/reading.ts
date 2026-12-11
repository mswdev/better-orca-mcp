import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of reading browser pages, one row per command path and alias. */
export const READING_ROWS: readonly ClassificationEntry[] = [
  entry("cli:full-screenshot", "exec", {
    reason:
      "Captures the whole page; the CLI saves it in its own private temp folder and prints the path (browser.fullScreenshot), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-basic.ts:189; src/cli/browser/browser-nav.ts; src/cli/screenshots/cli-screenshot-temp-file.ts:18; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:get", "exec", {
    reason:
      "Reads one property of a page element (browser.get), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-advanced.ts:134; src/cli/browser/browser-interact.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:is", "exec", {
    reason:
      "Checks a page element's state (browser.is), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-advanced.ts:141; src/cli/browser/browser-interact.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:pdf", "exec", {
    reason:
      "Exports the tab as PDF data in the answer; writes no file (browser.pdf), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-basic.ts:183; src/cli/browser/browser-nav.ts; src/cli/browser/browser-nav.ts:131; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:screenshot", "exec", {
    reason:
      "Captures the viewport; the CLI saves it in its own private temp folder and prints the path (browser.screenshot), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-basic.ts:51; src/cli/browser/browser-nav.ts; src/cli/screenshots/cli-screenshot-temp-file.ts:18; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:snapshot", "exec", {
    reason:
      "Captures the page's accessibility tree (browser.snapshot), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-basic.ts:30; src/cli/browser/browser-nav.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
];
