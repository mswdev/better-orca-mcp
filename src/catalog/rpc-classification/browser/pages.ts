import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the browser's page commands (`browser`): driving and reading one tab of Orca's built-in browser, which is signed in with the tab profile's cookies. Every page command except a short list first passes page admission (`src/main/runtime/browser/commands/browser-command-page-admission.ts:21`), which wakes the page: it restores a page Memory Saver freed, starts a saved server page, or brings the window's view forward. A caller chooses the page and the moment, so page reads are exec, not read (coordinator ruling). The exempt commands (`browser-commands-without-page-admission.ts`) are classed by what they do. */
export const RPC_BROWSER_PAGE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:browser.addWordToDictionary", "write", {
    reason: "Adds a word to the spell-check dictionary of the tab's profile; skips page admission.",
    source: rpcSource(
      "browser/browser-page-menu-rpc-methods.ts:18",
      "src/main/browser/agent-browser/commands/agent-browser-bridge-page-menu-commands.ts",
    ),
  }),
  entry("rpc:browser.back", "exec", {
    reason: "Goes back in the tab's history, loading that page with its sessions.",
    source: rpcSource(
      "browser/browser-core.ts:80",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.capture.start", "exec", {
    reason:
      "Starts recording the page's console and network events; page admission wakes the page first, so it is not a write only.",
    source: rpcSource(
      "browser/browser-core.ts:254",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.capture.stop", "exec", {
    reason:
      "Stops recording console and network events; page admission wakes the page first, so it is not a write only.",
    source: rpcSource(
      "browser/browser-core.ts:260",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.check", "exec", {
    reason: "Checks or unchecks a page checkbox; drives the page.",
    source: rpcSource("browser/browser-core.ts:158"),
  }),
  entry("rpc:browser.clear", "exec", {
    reason: "Clears a page field; drives the page.",
    source: rpcSource("browser/browser-core.ts:170"),
  }),
  entry("rpc:browser.click", "exec", {
    reason: "Clicks a page element; drives the page.",
    source: rpcSource("browser/browser-core.ts:49"),
  }),
  entry("rpc:browser.clipboardRead", "exec", {
    reason:
      "Reads the system clipboard of the machine showing the browser, outside the page, through agent-browser.",
    source: rpcSource("browser/browser-extras.ts:200"),
  }),
  entry("rpc:browser.clipboardWrite", "exec", {
    reason: "Writes caller text to the system clipboard of the machine showing the browser.",
    source: rpcSource("browser/browser-extras.ts:207"),
  }),
  entry("rpc:browser.console", "exec", {
    reason:
      "Returns the page's console messages; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:236",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.cookie.delete", "destructive", {
    reason: "Deletes a cookie of the tab's profile, which can sign the profile out of a site.",
    source: rpcSource("browser/browser-extras.ts:53"),
  }),
  entry("rpc:browser.cookie.get", "admin", {
    reason: "Returns the tab's cookies, session cookies included, which are site credentials.",
    source: rpcSource("browser/browser-extras.ts:39"),
  }),
  entry("rpc:browser.cookie.set", "destructive", {
    reason:
      "Sets a cookie of the tab's profile; an expiry in the past deletes it, as cookie.delete does, which can sign the profile out of a site.",
    source: rpcSource(
      "browser/browser-extras.ts:46",
      "src/main/browser/agent-browser/protocol/agent-browser-cookie-set-arguments.ts:11",
    ),
  }),
  entry("rpc:browser.dblclick", "exec", {
    reason: "Double-clicks a page element; drives the page.",
    source: rpcSource("browser/browser-core.ts:200"),
  }),
  entry("rpc:browser.dialogAccept", "exec", {
    reason: "Accepts the page's alert, confirm or prompt dialog, with caller text for a prompt.",
    source: rpcSource("browser/browser-extras.ts:217"),
  }),
  entry("rpc:browser.dialogDismiss", "exec", {
    reason: "Dismisses the page's dialog, which the page acts on.",
    source: rpcSource("browser/browser-extras.ts:224"),
  }),
  entry("rpc:browser.download", "exec", {
    reason: "Clicks an element and saves the download at a caller-chosen path on the host.",
    source: rpcSource("browser/browser-core.ts:266"),
  }),
  entry("rpc:browser.drag", "exec", {
    reason: "Drags between page elements; drives the page.",
    source: rpcSource("browser/browser-core.ts:140"),
  }),
  entry("rpc:browser.dropFiles", "exec", {
    reason: "Drops files from the host onto the page at a point, which can send them anywhere.",
    source: rpcSource("browser/browser-extras.ts:116"),
  }),
  entry("rpc:browser.eval", "exec", {
    reason:
      "Runs caller JavaScript in the page and returns its value, which can read the page's stored tokens and readable cookies, as storage.local.get does, and clear them, as storage.local.clear does; code the caller writes is exec.",
    source: rpcSource("browser/browser-core.ts:95"),
  }),
  entry("rpc:browser.exec", "destructive", {
    reason:
      "Runs any agent-browser command line against the tab, its file arguments resolved from a caller-chosen folder; the refused list leaves `cookies` and `storage` in, so it returns and clears the profile's cookies and stored tokens, as cookie.get and cookie.delete do.",
    source: rpcSource(
      "browser/browser-core.ts:248",
      "src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:126",
      "src/main/browser/agent-browser/commands/agent-browser-bridge-page-commands.ts:113",
    ),
  }),
  entry("rpc:browser.fill", "exec", {
    reason: "Fills a page field with caller text; drives the page.",
    source: rpcSource("browser/browser-text-rpc-methods.ts:11"),
  }),
  entry("rpc:browser.find", "exec", {
    reason: "Finds page elements by a locator and can act on them.",
    source: rpcSource("browser/browser-core.ts:230"),
  }),
  entry("rpc:browser.findInPage", "exec", {
    reason:
      "Finds text in the page and highlights it; it reads the page's content without page admission, and page reads are exec.",
    source: rpcSource(
      "browser/browser-page-find-rpc-methods.ts:8",
      "src/main/runtime/browser/commands/browser-navigation.ts:145",
    ),
  }),
  entry("rpc:browser.focus", "exec", {
    reason: "Focuses a page element; drives the page.",
    source: rpcSource("browser/browser-core.ts:164"),
  }),
  entry("rpc:browser.forward", "exec", {
    reason: "Goes forward in the tab's history, loading that page with its sessions.",
    source: rpcSource(
      "browser/browser-core.ts:206",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.fullScreenshot", "exec", {
    reason: "Captures the whole page; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:194",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.geolocation", "exec", {
    reason: "Sets the location the page is told it is at.",
    source: rpcSource("browser/browser-extras.ts:67"),
  }),
  entry("rpc:browser.get", "exec", {
    reason:
      "Returns a page element's text, value, attribute or the page's URL or title; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:218",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.goto", "exec", {
    reason: "Navigates the tab to a caller-chosen URL with the profile's sessions.",
    source: rpcSource("browser/browser-core.ts:55"),
  }),
  entry("rpc:browser.grab.await", "exec", {
    reason:
      "Waits for the person to pick a page element and returns what they picked; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:23",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.cancel", "write", {
    reason: "Cancels a pending element pick; skips page admission and reads nothing.",
    source: rpcSource("browser/browser-grab.ts:30"),
  }),
  entry("rpc:browser.grab.captureSelection", "exec", {
    reason:
      "Captures a picture and details of a region of the page; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:44",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.extractHover", "exec", {
    reason:
      "Returns the details of the page element under the pointer; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:51",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.navigate", "exec", {
    reason:
      "Moves the element pick to a parent or child element in the page; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:58",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.pickedPresent", "exec", {
    reason:
      "Says whether a picked element is still in the page by running Orca's grab script in it; it wakes no page, but a script run in a page is never a read.",
    source: rpcSource(
      "browser/browser-grab.ts:37",
      "src/main/runtime/browser/commands/browser-grab-commands.ts:203-216",
      "src/main/browser/element-grab/grab-picked-element.ts:13-25",
    ),
  }),
  entry("rpc:browser.grab.setMode", "exec", {
    reason:
      "Turns the page's element-pick mode on or off, drawing over the page; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:16",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.viewportBridge", "exec", {
    reason:
      "Turns on reporting of the page's viewport and markers to a viewer; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-grab.ts:65",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.grab.watch", "exec", {
    reason:
      "Subscribing streams the page's element-pick events; page admission wakes the page first, so subscribing is not a read.",
    source: rpcSource(
      "browser/browser-grab.ts:72",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.highlight", "exec", {
    reason: "Draws a highlight over a page element; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-core.ts:272",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.hover", "exec", {
    reason: "Moves the pointer over a page element; drives the page.",
    source: rpcSource("browser/browser-core.ts:134"),
  }),
  entry("rpc:browser.intercept.disable", "exec", {
    reason: "Stops intercepting the page's network requests.",
    source: rpcSource("browser/browser-extras.ts:81"),
  }),
  entry("rpc:browser.intercept.enable", "exec", {
    reason: "Intercepts the page's network requests that match caller patterns.",
    source: rpcSource("browser/browser-extras.ts:74"),
  }),
  entry("rpc:browser.intercept.list", "admin", {
    reason:
      "Lists the page's paused requests with their headers as sent, which carry Authorization and cookie values; page admission wakes the page first.",
    source: rpcSource(
      "browser/browser-extras.ts:88",
      "src/main/browser/cdp/debugger/cdp-debugger-events.ts:135",
      "src/main/browser/agent-browser/agent-browser-bridge.ts:181",
    ),
  }),
  entry("rpc:browser.is", "exec", {
    reason:
      "Says whether a page element is visible, enabled or checked; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:224",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.keyboardInsertText", "exec", {
    reason: "Inserts caller text at the page's focus; drives the page.",
    source: rpcSource("browser/browser-text-rpc-methods.ts:31"),
  }),
  entry("rpc:browser.keypress", "exec", {
    reason: "Presses a key in the page; drives the page.",
    source: rpcSource("browser/browser-core.ts:182"),
  }),
  entry("rpc:browser.mouseClick", "exec", {
    reason: "Clicks at a point in the page; drives the page.",
    source: rpcSource("browser/browser-extras.ts:109"),
  }),
  entry("rpc:browser.mouseDown", "exec", {
    reason: "Presses a mouse button in the page; drives the page.",
    source: rpcSource("browser/browser-extras.ts:102"),
  }),
  entry("rpc:browser.mouseMove", "exec", {
    reason: "Moves the pointer in the page; drives the page.",
    source: rpcSource("browser/browser-extras.ts:95"),
  }),
  entry("rpc:browser.mouseUp", "exec", {
    reason: "Releases a mouse button in the page; drives the page.",
    source: rpcSource("browser/browser-extras.ts:123"),
  }),
  entry("rpc:browser.mouseWheel", "exec", {
    reason: "Scrolls the page with the wheel; drives the page.",
    source: rpcSource("browser/browser-extras.ts:158"),
  }),
  entry("rpc:browser.network", "exec", {
    reason:
      "Returns the page's network requests; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:242",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.pdf", "exec", {
    reason:
      "Exports the tab as PDF data in the answer; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:188",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.readImage", "exec", {
    reason: "Fetches a caller-chosen image URL with the page's sessions and returns its bytes.",
    source: rpcSource(
      "browser/browser-page-menu-rpc-methods.ts:32",
      "src/main/browser/agent-browser/commands/agent-browser-bridge-page-menu-commands.ts:47",
    ),
  }),
  entry("rpc:browser.reload", "exec", {
    reason: "Reloads the page with its sessions.",
    source: rpcSource("browser/browser-page-load-rpc-methods.ts:7"),
  }),
  entry("rpc:browser.replaceMisspelling", "exec", {
    reason: "Replaces a misspelled word in the page's focused field, as typing would.",
    source: rpcSource(
      "browser/browser-page-menu-rpc-methods.ts:11",
      "src/main/browser/agent-browser/commands/agent-browser-bridge-page-menu-commands.ts",
    ),
  }),
  entry("rpc:browser.saveImage", "exec", {
    reason:
      "Downloads a caller-chosen URL with the page's sessions into the host's download folder.",
    source: rpcSource(
      "browser/browser-page-menu-rpc-methods.ts:25",
      "src/main/browser/agent-browser/commands/agent-browser-bridge-page-menu-commands.ts:42",
    ),
  }),
  entry("rpc:browser.screenshot", "exec", {
    reason: "Captures the viewport; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:89",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.scroll", "exec", {
    reason: "Scrolls the page; drives the page.",
    source: rpcSource("browser/browser-core.ts:74"),
  }),
  entry("rpc:browser.scrollIntoView", "exec", {
    reason: "Scrolls a page element into view; drives the page.",
    source: rpcSource("browser/browser-core.ts:212"),
  }),
  entry("rpc:browser.select", "exec", {
    reason: "Chooses an option in a page select element; drives the page.",
    source: rpcSource("browser/browser-core.ts:68"),
  }),
  entry("rpc:browser.selectAll", "exec", {
    reason: "Selects all text in a page element; drives the page.",
    source: rpcSource("browser/browser-core.ts:176"),
  }),
  entry("rpc:browser.setAudioMuted", "write", {
    reason: "Mutes or unmutes the tab; skips page admission.",
    source: rpcSource("browser/browser-extras.ts:151"),
  }),
  entry("rpc:browser.setCredentials", "exec", {
    reason: "Sets HTTP authentication credentials the page sends.",
    source: rpcSource("browser/browser-extras.ts:186"),
  }),
  entry("rpc:browser.setDevice", "exec", {
    reason: "Emulates a named device for the page.",
    source: rpcSource("browser/browser-extras.ts:165"),
  }),
  entry("rpc:browser.setHeaders", "exec", {
    reason: "Sets extra HTTP headers the page sends.",
    source: rpcSource("browser/browser-extras.ts:179"),
  }),
  entry("rpc:browser.setMedia", "exec", {
    reason: "Emulates the page's color scheme and reduced-motion setting.",
    source: rpcSource("browser/browser-extras.ts:193"),
  }),
  entry("rpc:browser.setOffline", "exec", {
    reason: "Takes the page offline or back online.",
    source: rpcSource("browser/browser-extras.ts:172"),
  }),
  entry("rpc:browser.setSiteColorScheme", "write", {
    reason: "Saves a color scheme for the page's site; skips page admission.",
    source: rpcSource(
      "browser/browser-extras.ts:144",
      "src/main/browser/site-settings/display/browser-site-display-store.ts",
    ),
  }),
  entry("rpc:browser.siteDisplay", "exec", {
    reason:
      "Shows the zoom and color scheme saved for the page's site. Resolving its target wakes a saved tab when its scope has none live, or the named page when it is not live, so the site loads and runs as the owner; it skips only the load wait.",
    source: rpcSource(
      "browser/browser-extras.ts:137",
      "src/main/runtime/browser/commands/browser-navigation.ts:113-120",
      "src/main/runtime/browser/commands/browser-command-targets.ts:178-209,252-302",
    ),
  }),
  entry("rpc:browser.snapshot", "exec", {
    reason:
      "Captures the page's accessibility tree; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:43",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.stop", "write", {
    reason: "Stops the page loading; skips page admission and drives nothing.",
    source: rpcSource(
      "browser/browser-page-load-rpc-methods.ts:14",
      "src/main/runtime/browser/commands/browser-commands-without-page-admission.ts",
    ),
  }),
  entry("rpc:browser.stopFindInPage", "write", {
    reason: "Ends a find in the page and clears its highlights.",
    source: rpcSource("browser/browser-page-find-rpc-methods.ts:15"),
  }),
  entry("rpc:browser.storage.local.clear", "destructive", {
    reason: "Clears the page's localStorage, which can sign it out of a site.",
    source: rpcSource("browser/browser-extras.ts:245"),
  }),
  entry("rpc:browser.storage.local.get", "admin", {
    reason: "Returns a localStorage value, where sites keep access tokens.",
    source: rpcSource("browser/browser-extras.ts:231"),
  }),
  entry("rpc:browser.storage.local.set", "exec", {
    reason: "Writes a localStorage value the page reads.",
    source: rpcSource("browser/browser-extras.ts:238"),
  }),
  entry("rpc:browser.storage.session.clear", "destructive", {
    reason: "Clears the page's sessionStorage, which can sign it out of a site.",
    source: rpcSource("browser/browser-extras.ts:266"),
  }),
  entry("rpc:browser.storage.session.get", "admin", {
    reason: "Returns a sessionStorage value, where sites keep access tokens.",
    source: rpcSource("browser/browser-extras.ts:252"),
  }),
  entry("rpc:browser.storage.session.set", "exec", {
    reason: "Writes a sessionStorage value the page reads.",
    source: rpcSource("browser/browser-extras.ts:259"),
  }),
  entry("rpc:browser.type", "exec", {
    reason: "Types caller text into the page; drives the page.",
    source: rpcSource("browser/browser-text-rpc-methods.ts:21"),
  }),
  entry("rpc:browser.upload", "exec", {
    reason: "Hands files from the host to a page's file input, which can send them anywhere.",
    source: rpcSource("browser/browser-core.ts:146"),
  }),
  entry("rpc:browser.viewport", "exec", {
    reason: "Sets the page's viewport size and scale.",
    source: rpcSource("browser/browser-extras.ts:60"),
  }),
  entry("rpc:browser.wait", "exec", {
    reason:
      "Waits for a page condition, including caller JavaScript (`fn`) that runs in the page as eval's does and can read and clear the page's stored tokens; code the caller writes is exec.",
    source: rpcSource(
      "browser/browser-core.ts:152",
      "src/main/browser/agent-browser/protocol/agent-browser-wait-arguments.ts:37",
    ),
  }),
  entry("rpc:browser.zoom", "write", {
    reason: "Zooms the page and saves the zoom for its site; skips page admission.",
    source: rpcSource(
      "browser/browser-extras.ts:130",
      "src/main/browser/site-settings/display/browser-site-display-store.ts",
    ),
  }),
];
