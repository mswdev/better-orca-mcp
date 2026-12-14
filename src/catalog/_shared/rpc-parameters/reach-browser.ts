import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "./reach-row.js";

/** What the parameters of the runtime's methods for the built-in browser (pages, tabs, profiles and hosting) reach, by method, then by parameter. */
export const RPC_BROWSER_PARAMETER_REACH: readonly RpcParameterReach[] = [
  pathReach("browser.clientHost.fileChannel.begin", "filename", {
    access: "write",
    scope: "download-name",
    detail: "the name the hosted page's download is saved under in the workspace",
    source: "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts:111",
  }),
  pathReach("browser.clientHost.fileChannel.read", "workspaceRelativePath", {
    access: "read",
    scope: "host",
    detail: "a workspace file, or any host file an agent named for an upload",
    source: "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts:86",
  }),
  selectorReach("browser.clientPage.initializationAction", "action.url", {
    selector: "third-party",
    detail: "the page loads it with the tab profile's cookies",
    source: "src/main/runtime/rpc/methods/browser/browser-page-initialization-action.ts:7",
  }),
  pathReach("browser.clientHost.fileChannel.write", "filename", {
    access: "write",
    scope: "download-name",
    detail: "the name the hosted page's download is saved under in the workspace",
    source: "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts:149",
  }),
  valueReach("browser.cookie.set", "expires", {
    kind: "switch",
    raisesTo: "destructive",
    detail: "an expiry in the past deletes the cookie, as cookie.delete does",
    source: "src/main/browser/agent-browser/protocol/agent-browser-cookie-set-arguments.ts:11",
  }),
  valueReach("browser.cookie.set", "value", {
    kind: "secret",
    detail: "a cookie value the page sends, which can be a session credential",
    source: "src/main/runtime/rpc/methods/browser/browser-extras.ts:46",
  }),
  pathReach("browser.download", "path", {
    access: "write",
    scope: "host",
    detail: "where the download is saved",
    source: "src/main/runtime/rpc/methods/browser/browser-core.ts:266",
  }),
  valueReach("browser.eval", "expression", {
    kind: "command",
    detail: "caller JavaScript the page runs, with the page's sessions and storage",
    source: "src/main/runtime/browser/commands/browser-capture.ts:78",
  }),
  pathReach("browser.dropFiles", "files", {
    access: "read",
    scope: "host",
    detail: "host files dropped onto the page, which can send them anywhere",
    source: "src/main/runtime/rpc/methods/browser/browser-extras.ts:116",
  }),
  valueReach("browser.exec", "command", {
    kind: "command",
    detail:
      "an agent-browser command line, split into words without a shell, that the runtime runs against the tab",
    source: "src/main/browser/agent-browser/agent-browser-bridge.ts:259",
  }),
  pathReach("browser.exec", "cwd", {
    access: "write",
    scope: "host",
    detail:
      "the folder the command's file operands are resolved from; agent-browser reads uploads and writes screenshots and downloads there",
    source: "src/main/browser/agent-browser/agent-browser-passthrough-paths.ts:61",
  }),
  selectorReach("browser.exec", "wslDistro", {
    selector: "other-machine",
    detail: "a WSL distro on the runtime's machine, which the call can start",
    source: "src/main/runtime/rpc/methods/browser/browser-core.ts:248",
  }),
  pathReach("browser.extensionReload", "path", {
    access: "read",
    scope: "host",
    detail: "an unpacked extension folder whose code the browser loads and runs",
    source: "src/main/runtime/rpc/methods/browser/browser-extension-rpc-methods.ts:21",
  }),
  pathReach("browser.fileChooserAnswer", "files", {
    access: "read",
    scope: "host",
    detail: "host files handed to the page's file picker; the runtime checks only that they exist",
    source: "src/main/browser/guest-lifecycle/prompts/browser-file-chooser-viewers.ts:100",
  }),
  selectorReach("browser.goto", "url", {
    selector: "third-party",
    detail: "the page loads it with the tab profile's cookies",
    source: "src/main/runtime/rpc/methods/browser/browser-core.ts:55",
  }),
  selectorReach("browser.openUrl", "url", {
    selector: "third-party",
    detail: "the hosting client's browser opens it",
    source: "src/main/runtime/rpc/methods/browser/browser-tab-lifecycle-rpc-methods.ts:27",
  }),
  pathReach("browser.profileImportFromBrowser", "browserProfile", {
    access: "read",
    scope: "host",
    detail:
      "a profile folder of an installed browser, whose cookie store is read with that browser's key; separators and `..` are refused",
    source: "src/main/runtime/browser/commands/browser-profiles.ts:267",
  }),
  selectorReach("browser.readImage", "url", {
    selector: "third-party",
    detail: "fetched with the page's cookies; the bytes come back in the answer",
    source: "src/main/runtime/rpc/methods/browser/browser-page-menu-rpc-methods.ts:32",
  }),
  selectorReach("browser.saveImage", "url", {
    selector: "third-party",
    detail: "fetched with the page's cookies and saved in the host's download folder",
    source: "src/main/runtime/rpc/methods/browser/browser-page-menu-rpc-methods.ts:25",
  }),
  valueReach("browser.storage.local.set", "value", {
    kind: "secret",
    detail: "a localStorage value the page reads, where sites keep access tokens",
    source: "src/main/browser/agent-browser/commands/agent-browser-bridge-page-commands.ts:124",
  }),
  valueReach("browser.storage.session.set", "value", {
    kind: "secret",
    detail: "a sessionStorage value the page reads, where sites keep access tokens",
    source: "src/main/runtime/rpc/methods/browser/browser-extras.ts:259",
  }),
  valueReach("browser.setCredentials", "pass", {
    kind: "secret",
    detail: "an HTTP authentication password the page sends",
    source: "src/main/runtime/rpc/methods/browser/browser-extras.ts:186",
  }),
  valueReach("browser.setHeaders", "headers", {
    kind: "secret",
    detail: "extra HTTP headers the page sends, which can carry an Authorization header",
    source: "src/main/runtime/rpc/methods/browser/browser-extras.ts:179",
  }),
  selectorReach("browser.tabCreate", "url", {
    selector: "third-party",
    detail: "the page loads it with the tab profile's cookies",
    source: "src/main/runtime/rpc/methods/browser/browser-tab-lifecycle-rpc-methods.ts:14",
  }),
  pathReach("browser.upload", "files", {
    access: "read",
    scope: "host",
    detail: "host files handed to the page's file input, which can send them anywhere",
    source: "src/main/runtime/rpc/methods/browser/browser-core.ts:146",
  }),
  valueReach("browser.wait", "fn", {
    kind: "command",
    detail: "caller JavaScript the page runs until it returns true, as eval runs an expression",
    source: "src/main/browser/agent-browser/protocol/agent-browser-wait-arguments.ts:37",
  }),
];
