/**
 * The runtime methods not classified yet: every method Orca registers at the pinned release
 * (`orca-pin.json`) that has no row in the classification table. Each one is unclassified, so only
 * the `full` tier may call it (default deny).
 *
 * This list only shrinks. The default-deny test fails when a method is neither classified nor
 * listed here, when a listed method is classified, and when the list grows. Remove a name when its
 * family's rows land.
 */

/** Unclassified runtime method names, sorted. */
export const PENDING_RPC_METHODS: readonly string[] = [
  "artifacts.delete",
  "artifacts.getPublishedLink",
  "artifacts.list",
  "artifacts.publish",
  "artifacts.share",
  "artifacts.unshare",
  "artifacts.update",
  "botShare.provisionPhone",
  "botShare.revokePhone",
  "clipboard.abortImageUpload",
  "clipboard.appendImageUploadChunk",
  "clipboard.commitImageUpload",
  "clipboard.saveImageAsTempFile",
  "clipboard.startImageUpload",
  "desktop.openWindowInBackground",
  "desktopBrowserBridge.attach",
  "desktopBrowserBridge.downloadAbort",
  "desktopBrowserBridge.downloadWrite",
  "desktopBrowserBridge.fileRead",
  "desktopBrowserBridge.result",
  "desktopBrowserBridge.resultChunk",
  "layout.apply",
  "layout.getRemoteSnapshots",
  "layout.reopenHeldPanes",
  "layout.reportView",
  "layout.startWslHeldPanes",
  "layout.subscribe",
  "layout.unsubscribe",
  "linkPreview.get",
  "markdown.readTab",
  "markdown.saveTab",
  "mobileRelay.hosts.list",
  "mobileRelay.hosts.unwatchRows",
  "mobileRelay.hosts.worktrees",
  "mobileRelay.projectSections",
  "mobileWeb.bundle.brotliRange",
  "mobileWeb.bundle.chunk",
  "mobileWeb.bundle.localeCatalog",
  "mobileWeb.bundle.manifest",
  "mobileWeb.bundle.range",
  "pairedServerAsks.decide",
  "pairedServerAsks.list",
  "pairedServerAsks.servers",
  "pairedServerAsks.setServerAccess",
  "reference.find",
  "reference.list",
  "sharedBots.phone.accept",
  "sharedBots.phone.decline",
  "sharedBots.phone.list",
  "sharedBots.phone.provision",
];
