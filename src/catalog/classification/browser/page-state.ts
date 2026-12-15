import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `browser identity get` (and its alias) takes no flags of its own; any flag a later Orca adds is not trusted. */
const BROWSER_IDENTITY_GET_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

/** Which `extension list` calls only read: which browser profile's extensions. */
const EXTENSION_LIST_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "profile",
      reason:
        "The browser profile whose extensions are listed (src/cli/browser/browser-extension.ts:13-17; src/main/runtime/rpc/methods/browser/browser-extension-rpc-methods.ts:11-17).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of browser page state, capture and settings, one row per command path and alias. */
export const PAGE_STATE_ROWS: readonly ClassificationEntry[] = [
  entry("cli:browser identity get", "read", {
    reason:
      "Shows the browser identity the host uses (browser.identity.get), after checking that the runtime supports it (status.get).",
    source: "src/cli/specs/browser-basic.ts:8; src/cli/browser/browser-identity.ts:18-35,54-61",
    argumentRule: BROWSER_IDENTITY_GET_RULE,
  }),
  entry("cli:browser identity set", "admin", {
    reason:
      "Changes the browser identity setting for every page the host renders (browser.identity.set).",
    source: "src/cli/specs/browser-basic.ts:15; src/cli/browser/browser-identity.ts",
  }),
  entry("cli:browser identity show", "read", {
    reason:
      "Alias of browser identity get: shows the browser identity the host uses (browser.identity.get), after checking that the runtime supports it (status.get).",
    source:
      "src/cli/specs/browser-basic.ts:8; src/cli/browser/browser-identity.ts:18-35,54-61 (alias of browser identity get)",
    argumentRule: BROWSER_IDENTITY_GET_RULE,
  }),
  entry("cli:capture start", "write", {
    reason:
      "Starts recording the page's console and network events; changes no page (browser.capture.start).",
    source: "src/cli/specs/browser-advanced.ts:90; src/cli/browser/browser-capture.ts",
  }),
  entry("cli:capture stop", "write", {
    reason: "Stops recording console and network events (browser.capture.stop).",
    source: "src/cli/specs/browser-advanced.ts:96; src/cli/browser/browser-capture.ts",
  }),
  entry("cli:clipboard read", "exec", {
    reason:
      "Reads the system clipboard of the machine showing the browser, outside the page, through agent-browser (browser.clipboardRead).",
    source:
      "src/cli/specs/browser-advanced.ts:193; src/cli/browser/browser-env.ts; src/main/browser/agent-browser/commands/agent-browser-bridge-page-commands.ts:40",
  }),
  entry("cli:clipboard write", "exec", {
    reason:
      "Writes caller text to the system clipboard of the machine showing the browser (browser.clipboardWrite).",
    source: "src/cli/specs/browser-advanced.ts:199; src/cli/browser/browser-env.ts",
  }),
  entry("cli:console", "exec", {
    reason:
      "Shows the page's console entries (browser.console), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-advanced.ts:102; src/cli/browser/browser-capture.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:cookie delete", "destructive", {
    reason: "Deletes a cookie; Orca marks it destructive (browser.cookie.delete).",
    source: "src/cli/specs/browser-advanced.ts:50; src/cli/browser/browser-cookie.ts",
  }),
  entry("cli:cookie get", "admin", {
    reason:
      "Returns the tab's cookies, session cookies included, which are site credentials (browser.cookie.get).",
    source: "src/cli/specs/browser-advanced.ts:26; src/cli/browser/browser-cookie.ts",
  }),
  entry("cli:cookie set", "destructive", {
    reason:
      "Sets a cookie of the tab's profile (browser.cookie.set), which can overwrite a stored sign-in; --expires takes any time from 0, and a past one deletes the cookie, as cookie delete does.",
    source:
      "src/cli/specs/browser-advanced.ts:32; src/cli/browser/browser-cookie.ts:16; src/main/browser/agent-browser/protocol/agent-browser-cookie-set-arguments.ts:11",
  }),
  entry("cli:eval", "exec", {
    reason:
      "Runs caller JavaScript in the page (browser.eval), which can read and clear the page's stored tokens and readable cookies; code the caller writes is exec.",
    source: "src/cli/specs/browser-basic.ts:116; src/cli/browser/browser-nav.ts",
  }),
  entry("cli:exec", "destructive", {
    reason:
      "Runs any agent-browser command line against the tab (browser.exec); the refused list leaves `cookies` and `storage` in, so it can clear the profile's cookies and stored tokens, as cookie delete does.",
    source:
      "src/cli/specs/browser-basic.ts:266; src/cli/browser/browser-tab.ts; src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:126",
  }),
  entry("cli:extension list", "read", {
    reason: "Lists installed browser extensions (browser.extensionList).",
    source: "src/cli/specs/browser-advanced.ts:7; src/cli/browser/browser-extension.ts",
    argumentRule: EXTENSION_LIST_RULE,
  }),
  entry("cli:extension reload", "exec", {
    reason: "Reloads an unpacked extension, which runs its code (browser.extensionReload).",
    source: "src/cli/specs/browser-advanced.ts:14; src/cli/browser/browser-extension.ts",
  }),
  entry("cli:geolocation", "exec", {
    reason: "Overrides the page's geolocation; drives the browser (browser.geolocation).",
    source: "src/cli/specs/browser-advanced.ts:65; src/cli/browser/browser-env.ts",
  }),
  entry("cli:intercept disable", "exec", {
    reason: "Stops request interception (browser.intercept.disable).",
    source: "src/cli/specs/browser-advanced.ts:78; src/cli/browser/browser-capture.ts",
  }),
  entry("cli:intercept enable", "exec", {
    reason: "Pauses the page's matching requests (browser.intercept.enable).",
    source: "src/cli/specs/browser-advanced.ts:72; src/cli/browser/browser-capture.ts",
  }),
  entry("cli:intercept list", "admin", {
    reason:
      "Lists the page's paused requests with their headers as sent, which carry Authorization and cookie values (browser.intercept.list); page admission wakes the page first.",
    source:
      "src/cli/specs/browser-advanced.ts:84; src/cli/browser/browser-capture.ts; src/main/browser/cdp/debugger/cdp-debugger-events.ts:135; src/main/browser/agent-browser/agent-browser-bridge.ts:181; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80",
  }),
  entry("cli:network", "exec", {
    reason:
      "Shows the page's network requests (browser.network), but is not a read. Page admission wakes the page first, even with no flags: it restores a page Memory Saver freed, starts a saved serve page, or sends browser:activateView to the window, and a caller chooses the page and the moment.",
    source:
      "src/cli/specs/browser-advanced.ts:108; src/cli/browser/browser-capture.ts; src/main/runtime/browser/commands/browser-command-page-admission.ts:21-80; src/main/runtime/browser/commands/browser-command-targets.ts:53-120,153-176,239-300",
  }),
  entry("cli:set credentials", "exec", {
    reason: "Sets HTTP authentication credentials the page sends (browser.setCredentials).",
    source: "src/cli/specs/browser-advanced.ts:179; src/cli/browser/browser-env.ts",
  }),
  entry("cli:set device", "exec", {
    reason: "Emulates a device in the page (browser.setDevice).",
    source: "src/cli/specs/browser-advanced.ts:161; src/cli/browser/browser-env.ts",
  }),
  entry("cli:set headers", "exec", {
    reason: "Sets extra HTTP headers the page sends (browser.setHeaders).",
    source: "src/cli/specs/browser-advanced.ts:173; src/cli/browser/browser-env.ts",
  }),
  entry("cli:set media", "exec", {
    reason: "Sets the page's media preferences (browser.setMedia).",
    source: "src/cli/specs/browser-advanced.ts:185; src/cli/browser/browser-env.ts",
  }),
  entry("cli:set offline", "exec", {
    reason: "Turns the page's network off or on (browser.setOffline).",
    source: "src/cli/specs/browser-advanced.ts:167; src/cli/browser/browser-env.ts",
  }),
  entry("cli:storage local clear", "destructive", {
    reason:
      "Clears the page's localStorage; Orca marks it destructive (browser.storage.local.clear).",
    source: "src/cli/specs/browser-advanced.ts:229; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:storage local get", "admin", {
    reason:
      "Returns a localStorage value, where sites keep access tokens; credential stores are admin, like cookies (browser.storage.local.get).",
    source: "src/cli/specs/browser-advanced.ts:217; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:storage local set", "exec", {
    reason: "Writes a localStorage value the page reads (browser.storage.local.set).",
    source: "src/cli/specs/browser-advanced.ts:223; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:storage session clear", "destructive", {
    reason:
      "Clears the page's sessionStorage; Orca marks it destructive (browser.storage.session.clear).",
    source: "src/cli/specs/browser-advanced.ts:248; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:storage session get", "admin", {
    reason:
      "Returns a sessionStorage value, where sites keep access tokens; credential stores are admin, like cookies (browser.storage.session.get).",
    source: "src/cli/specs/browser-advanced.ts:236; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:storage session set", "exec", {
    reason: "Writes a sessionStorage value the page reads (browser.storage.session.set).",
    source: "src/cli/specs/browser-advanced.ts:242; src/cli/browser/browser-storage.ts",
  }),
  entry("cli:viewport", "exec", {
    reason: "Resizes the page viewport; drives the browser (browser.viewport).",
    source: "src/cli/specs/browser-advanced.ts:58; src/cli/browser/browser-env.ts",
  }),
];
