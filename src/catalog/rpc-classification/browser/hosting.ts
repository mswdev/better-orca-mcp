import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the browser's tabs, profiles and hosting (`browser`): opening, switching and closing tabs, the session profiles that hold each tab's cookies, and the protocol by which a paired Orca client hosts or streams pages for this runtime. The hosting protocol (`browser.clientHost.*`) answers only a paired runtime client attached as the browser host, which receives every page command sent to the pages it hosts and answers them, so it is admin. */
export const RPC_BROWSER_HOSTING_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:browser.certificate.proceed", "admin", {
    reason:
      "Trusts a certificate the browser refused, for that site in the tab's profile, so the page loads over a connection the browser could not verify.",
    source: rpcSource(
      "browser/browser-core.ts:61",
      "src/main/browser/certificate-trust/browser-certificate-trust-controller.ts:158",
    ),
  }),
  entry("rpc:browser.clientHost.attach", "admin", {
    reason:
      "Subscribing attaches the caller as the host of this runtime's client pages; it then receives their page commands, typed text included, and answers them.",
    source: rpcSource(
      "browser/browser-client-host.ts:33",
      "src/main/runtime/rpc/methods/browser/browser-client-host.ts",
    ),
  }),
  entry("rpc:browser.clientHost.commandResult", "admin", {
    reason:
      "Answers a page command as the attached browser host; the runtime hands the answer to whoever sent the command.",
    source: rpcSource(
      "browser/browser-client-host.ts:206",
      "src/main/runtime/rpc/methods/browser/browser-client-host.ts",
    ),
  }),
  entry("rpc:browser.clientHost.commandResultChunk", "admin", {
    reason: "Sends one chunk of a page command's answer as the attached browser host.",
    source: rpcSource(
      "browser/browser-client-host.ts:219",
      "src/main/runtime/rpc/methods/browser/browser-client-host.ts",
    ),
  }),
  entry("rpc:browser.clientHost.fileChannel.abort", "admin", {
    reason: "Ends a file transfer of the attached browser host.",
    source: rpcSource(
      "browser/browser-client-file-channel.ts:183",
      "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts",
    ),
  }),
  entry("rpc:browser.clientHost.fileChannel.begin", "admin", {
    reason:
      "Starts a download from a hosted page into the workspace, as the attached browser host.",
    source: rpcSource(
      "browser/browser-client-file-channel.ts:111",
      "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts",
    ),
  }),
  entry("rpc:browser.clientHost.fileChannel.read", "admin", {
    reason:
      "Reads a workspace file, or a host file an agent named for upload, for the attached browser host.",
    source: rpcSource(
      "browser/browser-client-file-channel.ts:80",
      "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts",
    ),
  }),
  entry("rpc:browser.clientHost.fileChannel.write", "admin", {
    reason: "Writes a hosted page's download into the workspace, as the attached browser host.",
    source: rpcSource(
      "browser/browser-client-file-channel.ts:149",
      "src/main/runtime/rpc/methods/browser/browser-client-file-channel.ts",
    ),
  }),
  entry("rpc:browser.clientHost.pageMetadata", "admin", {
    reason:
      "Reports a hosted page's address, title and loading state as its attached browser host.",
    source: rpcSource(
      "browser/browser-client-host.ts:248",
      "src/main/runtime/rpc/methods/browser/browser-client-host.ts",
    ),
  }),
  entry("rpc:browser.clientHost.requestResult", "admin", {
    reason: "Answers a runtime request as a paired browser host.",
    source: rpcSource(
      "browser/browser-client-host.ts:231",
      "src/main/runtime/rpc/methods/browser/browser-client-host.ts",
    ),
  }),
  entry("rpc:browser.clientPage.initializationAction", "exec", {
    reason: "Navigates a client-hosted page to a caller-chosen URL, or stops it, while it starts.",
    source: rpcSource(
      "browser/browser-page-initialization-action.ts:7",
      "src/main/runtime/browser/client-pages/runtime-browser-workspace-routing.ts:41",
    ),
  }),
  entry("rpc:browser.downloadCopyStream", "exec", {
    reason:
      "Subscribing claims a finished download's copy offer and streams the file's bytes off the host to the device it was offered to; a paired device that does not claim to be an agent passes the agent refusal.",
    source: rpcSource(
      "browser/browser-screencast.ts:100",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:39",
    ),
  }),
  entry("rpc:browser.extensionList", "read", {
    reason: "Lists the browser extensions installed in a profile.",
    source: rpcSource("browser/browser-extension-rpc-methods.ts:11"),
  }),
  entry("rpc:browser.extensionReload", "exec", {
    reason: "Reloads an unpacked extension from a host folder, which runs its code.",
    source: rpcSource("browser/browser-extension-rpc-methods.ts:21"),
  }),
  entry("rpc:browser.fileChooserAnswer", "exec", {
    reason: "Answers a page's file picker with host files, which the page can send anywhere.",
    source: rpcSource(
      "browser/browser-screencast.ts:75",
      "src/main/browser/guest-lifecycle/prompts/browser-file-chooser-viewers.ts:100",
    ),
  }),
  entry("rpc:browser.identity.get", "read", {
    reason: "Shows the browser identity the host uses.",
    source: rpcSource("browser/browser-identity-rpc.ts:37"),
  }),
  entry("rpc:browser.identity.set", "admin", {
    reason: "Changes the browser identity setting for every page the host renders.",
    source: rpcSource("browser/browser-identity-rpc.ts:47"),
  }),
  entry("rpc:browser.openUrl", "exec", {
    reason:
      "Opens a caller-chosen URL in the hosting client's browser. `fromTabId` can name any tab; it only places the new tab beside it.",
    source: rpcSource("browser/browser-tab-lifecycle-rpc-methods.ts:27"),
  }),
  entry("rpc:browser.pagePromptAnswer", "exec", {
    reason: "Answers a page's prompt for the device streaming the page, which the page acts on.",
    source: rpcSource("browser/browser-screencast.ts:65"),
  }),
  entry("rpc:browser.profileClearCookies", "destructive", {
    reason:
      "Deletes every cookie of a browser profile, signing it out of every site; a paired device that does not claim to be an agent passes the agent refusal.",
    source: rpcSource(
      "browser/browser-profile-rpc-methods.ts:101",
      "src/main/browser/cookies/browser-profile-cookie-clear.ts:5",
    ),
  }),
  entry("rpc:browser.profileClearDefaultCookies", "destructive", {
    reason:
      "Deletes the default profile's session cookies, signing it out of sites; a paired device that does not claim to be an agent passes the agent refusal.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:91"),
  }),
  entry("rpc:browser.profileClearGoogleCookies", "destructive", {
    reason: "Deletes a browser profile's Google cookies, signing it out of Google.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:84"),
  }),
  entry("rpc:browser.profileCreate", "write", {
    reason: "Creates an empty browser session profile.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:56"),
  }),
  entry("rpc:browser.profileDelete", "destructive", {
    reason: "Deletes a browser profile and its sessions.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:63"),
  }),
  entry("rpc:browser.profileDetectBrowsers", "read", {
    reason:
      "Lists the browsers installed on the host and their profile names; paths and keychain names stay on the host.",
    source: rpcSource(
      "browser/browser-profile-rpc-methods.ts:70",
      "src/main/runtime/browser/commands/browser-profiles.ts:254",
    ),
  }),
  entry("rpc:browser.profileImportFromBrowser", "admin", {
    reason:
      "Copies another browser's cookies, its sign-ins, into a profile, reading that browser's cookie store and its key.",
    source: rpcSource(
      "browser/browser-profile-rpc-methods.ts:77",
      "src/main/runtime/browser/commands/browser-profiles.ts:267",
    ),
  }),
  entry("rpc:browser.profileList", "read", {
    reason: "Lists browser session profiles.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:49"),
  }),
  entry("rpc:browser.readPrintPdf", "exec", {
    reason:
      "Returns, in slices, the PDF of a signed-in page printed for the calling device, a page read, and its last slice releases the print.",
    source: rpcSource(
      "browser/browser-screencast.ts:85",
      "src/main/browser/guest-lifecycle/prompts/browser-print-viewers.ts:145",
    ),
  }),
  entry("rpc:browser.releaseDownloadCopy", "write", {
    reason:
      "Lets go of a download's copy offer; a paired device that does not claim to be an agent passes the agent refusal.",
    source: rpcSource("browser/browser-screencast.ts:128"),
  }),
  entry("rpc:browser.releasePrintPdf", "write", {
    reason: "Lets go of a printed PDF handed to the calling device.",
    source: rpcSource("browser/browser-screencast.ts:93"),
  }),
  entry("rpc:browser.screencast", "exec", {
    reason:
      "Subscribing streams the page's frames and can resize its viewport; a page read, which wakes the page, so subscribing is not a read.",
    source: rpcSource(
      "browser/browser-screencast.ts:36",
      "src/main/runtime/browser/screencast/browser-screencast-binary-control.ts",
    ),
  }),
  entry("rpc:browser.screencast.ack", "write", {
    reason: "Acknowledges a screencast frame of the caller's own stream.",
    source: rpcSource("browser/browser-screencast.ts:180"),
  }),
  entry("rpc:browser.screencast.reclaimForDesktop", "write", {
    reason:
      "Takes pages back from a phone that is driving them, ending its streams; a paired device that does not claim to be an agent passes the agent refusal.",
    source: rpcSource("browser/browser-screencast.ts:138"),
  }),
  entry("rpc:browser.screencast.unsubscribe", "write", {
    reason:
      "Ends any runtime subscription by its id, another client's stream included (a browser host's id is `browser-client-host:<client id>`); a teammate ends only its own connection's.",
    source: rpcSource("browser/browser-screencast.ts:156"),
  }),
  entry("rpc:browser.tabAnnotations", "read", {
    reason: "Shows the person's unsent notes on a tab; sends nothing.",
    source: rpcSource("browser/browser-core.ts:119"),
  }),
  entry("rpc:browser.tabClose", "destructive", {
    reason: "Closes a tab.",
    source: rpcSource("browser/browser-tab-lifecycle-rpc-methods.ts:34"),
  }),
  entry("rpc:browser.tabCreate", "exec", {
    reason:
      "Opens a tab at a caller-chosen URL. `splitFromTabId` can name any tab; it only places the new tab beside it.",
    source: rpcSource("browser/browser-tab-lifecycle-rpc-methods.ts:14"),
  }),
  entry("rpc:browser.tabCurrent", "read", {
    reason: "Shows the active browser tab.",
    source: rpcSource("browser/browser-core.ts:113"),
  }),
  entry("rpc:browser.tabList", "read", {
    reason: "Lists open browser tabs.",
    source: rpcSource("browser/browser-core.ts:101"),
  }),
  entry("rpc:browser.tabProfileClone", "exec", {
    reason: "Opens a copy of a tab in another profile, loading the page there.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:42"),
  }),
  entry("rpc:browser.tabProfileShow", "exec", {
    reason: "Shows a tab's profile; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-profile-rpc-methods.ts:35",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.tabSetProfile", "exec", {
    reason: "Moves a tab to another profile and reloads it with that profile's sessions.",
    source: rpcSource("browser/browser-profile-rpc-methods.ts:28"),
  }),
  entry("rpc:browser.tabShow", "exec", {
    reason: "Shows one browser tab; page admission wakes the page first, so it is not a read.",
    source: rpcSource(
      "browser/browser-core.ts:107",
      "src/main/runtime/browser/commands/browser-command-page-admission.ts:21",
    ),
  }),
  entry("rpc:browser.tabSwitch", "exec", {
    reason: "Switches the active tab, which later page commands act on, waking it.",
    source: rpcSource("browser/browser-core.ts:125"),
  }),
];
