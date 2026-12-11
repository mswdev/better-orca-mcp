import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of reading browser pages, one row per command path and alias. */
export const READING_ROWS: readonly ClassificationEntry[] = [
  entry("cli:full-screenshot", "read", {
    reason:
      "Captures the whole page; the CLI saves it in its own private temp folder and prints the path (browser.fullScreenshot).",
    source:
      "src/cli/specs/browser-basic.ts:189; src/cli/browser/browser-nav.ts; src/cli/screenshots/cli-screenshot-temp-file.ts:18",
  }),
  entry("cli:get", "read", {
    reason: "Reads one property of a page element (browser.get).",
    source: "src/cli/specs/browser-advanced.ts:134; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:is", "read", {
    reason: "Checks a page element's state (browser.is).",
    source: "src/cli/specs/browser-advanced.ts:141; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:pdf", "read", {
    reason: "Exports the tab as PDF data in the answer; writes no file (browser.pdf).",
    source:
      "src/cli/specs/browser-basic.ts:183; src/cli/browser/browser-nav.ts; src/cli/browser/browser-nav.ts:131",
  }),
  entry("cli:screenshot", "read", {
    reason:
      "Captures the viewport; the CLI saves it in its own private temp folder and prints the path (browser.screenshot).",
    source:
      "src/cli/specs/browser-basic.ts:51; src/cli/browser/browser-nav.ts; src/cli/screenshots/cli-screenshot-temp-file.ts:18",
  }),
  entry("cli:snapshot", "read", {
    reason: "Captures the page's accessibility tree (browser.snapshot).",
    source: "src/cli/specs/browser-basic.ts:30; src/cli/browser/browser-nav.ts",
  }),
];
