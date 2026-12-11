import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of browser input, one row per command path and alias. */
export const INTERACTION_ROWS: readonly ClassificationEntry[] = [
  entry("cli:check", "exec", {
    reason: "Checks a checkbox or radio; drives the browser (browser.check).",
    source: "src/cli/specs/browser-basic.ts:142; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:clear", "exec", {
    reason: "Clears an input; drives the browser (browser.clear).",
    source: "src/cli/specs/browser-basic.ts:163; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:click", "exec", {
    reason: "Clicks a page element; drives the browser (browser.click).",
    source: "src/cli/specs/browser-basic.ts:61; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:dblclick", "exec", {
    reason: "Double-clicks a page element; drives the browser (browser.dblclick).",
    source: "src/cli/specs/browser-advanced.ts:114; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:dialog accept", "exec", {
    reason: "Accepts a page dialog, optionally with caller text (browser.dialogAccept).",
    source: "src/cli/specs/browser-advanced.ts:205; src/cli/browser/browser-env.ts",
  }),
  entry("cli:dialog dismiss", "exec", {
    reason: "Dismisses a page dialog; drives the browser (browser.dialogDismiss).",
    source: "src/cli/specs/browser-advanced.ts:211; src/cli/browser/browser-env.ts",
  }),
  entry("cli:download", "exec", {
    reason: "Clicks an element and saves the download at a caller-chosen path (browser.download).",
    source:
      "src/cli/specs/browser-advanced.ts:255; src/cli/browser/browser-interact.ts; src/cli/browser/browser-interact.ts:276",
  }),
  entry("cli:drag", "exec", {
    reason: "Drags between page elements; drives the browser (browser.drag).",
    source: "src/cli/specs/browser-basic.ts:202; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:fill", "exec", {
    reason: "Fills an input with caller text; drives the browser (browser.fill).",
    source: "src/cli/specs/browser-basic.ts:71; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:find", "exec", {
    reason:
      "Finds an element by locator and performs the caller's action on it, such as click or fill (browser.find).",
    source: "src/cli/specs/browser-advanced.ts:154; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:focus", "exec", {
    reason: "Focuses a page element; drives the browser (browser.focus).",
    source: "src/cli/specs/browser-basic.ts:156; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:highlight", "exec", {
    reason: "Draws a highlight on a page element; drives the browser (browser.highlight).",
    source: "src/cli/specs/browser-advanced.ts:261; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:hover", "exec", {
    reason: "Hovers over a page element; drives the browser (browser.hover).",
    source: "src/cli/specs/browser-basic.ts:195; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:inserttext", "exec", {
    reason: "Inserts caller text at the page focus (browser.keyboardInsertText).",
    source: "src/cli/specs/browser-advanced.ts:148; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:keypress", "exec", {
    reason: "Presses a key in the page (browser.keypress).",
    source: "src/cli/specs/browser-basic.ts:177; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:mouse click", "exec", {
    reason: "Clicks at page coordinates (browser.mouseClick).",
    source: "src/cli/specs/browser-mouse.ts:7; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:mouse down", "exec", {
    reason: "Presses a mouse button in the page (browser.mouseDown).",
    source: "src/cli/specs/browser-mouse.ts:26; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:mouse move", "exec", {
    reason: "Moves the mouse in the page (browser.mouseMove).",
    source: "src/cli/specs/browser-mouse.ts:17; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:mouse up", "exec", {
    reason: "Releases a mouse button in the page (browser.mouseUp).",
    source: "src/cli/specs/browser-mouse.ts:36; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:mouse wheel", "exec", {
    reason: "Scrolls the wheel in the page (browser.mouseWheel).",
    source: "src/cli/specs/browser-mouse.ts:46; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:scroll", "exec", {
    reason: "Scrolls the page; drives the browser (browser.scroll).",
    source: "src/cli/specs/browser-basic.ts:92; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:scrollintoview", "exec", {
    reason: "Scrolls an element into view; drives the browser (browser.scrollIntoView).",
    source: "src/cli/specs/browser-advanced.ts:127; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:select", "exec", {
    reason: "Selects a dropdown option; drives the browser (browser.select).",
    source: "src/cli/specs/browser-basic.ts:85; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:select-all", "exec", {
    reason: "Selects the text of an input; drives the browser (browser.selectAll).",
    source: "src/cli/specs/browser-basic.ts:170; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:type", "exec", {
    reason: "Types caller text at the page focus (browser.type).",
    source: "src/cli/specs/browser-basic.ts:79; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:uncheck", "exec", {
    reason: "Unchecks a checkbox or radio; drives the browser (browser.check).",
    source: "src/cli/specs/browser-basic.ts:149; src/cli/browser/browser-interact.ts",
  }),
  entry("cli:upload", "exec", {
    reason:
      "Hands files from the runtime's machine to a page's file input, which can send them anywhere (browser.upload).",
    source: "src/cli/specs/browser-basic.ts:208; src/cli/browser/browser-interact.ts",
  }),
];
