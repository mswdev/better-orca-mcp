import { describe, expect, it } from "vitest";
import { CLASSIFICATION_TABLE } from "../../classification-table.js";
import type { OperationClass } from "../../operation.js";
import {
  RPC_CALLER_NAME_PATTERN,
  RPC_MACHINE_NAME_PATTERN,
  RPC_REMOTE_NAME_PATTERN,
} from "../rpc-backend-handling.js";
import { getRpcCatalog } from "../rpc-catalog.js";
import { COMMON_SELECTORS, findParameterReach, RPC_PARAMETER_REACH } from "./parameter-reach.js";
import { PATH_SCOPES, type RpcParameterReach } from "./reach-row.js";

const catalog = getRpcCatalog();
const RPC_PREFIX = "rpc:";

/** Each classified runtime method's class, by method name. */
const CLASSES: ReadonlyMap<string, OperationClass> = new Map(
  CLASSIFICATION_TABLE.filter((entry) => entry.operation.startsWith(RPC_PREFIX)).map((entry) => [
    entry.operation.slice(RPC_PREFIX.length),
    entry.operationClass,
  ]),
);

/** Each classified runtime method's class reason, by method name. */
const REASONS: ReadonlyMap<string, string> = new Map(
  CLASSIFICATION_TABLE.filter((entry) => entry.operation.startsWith(RPC_PREFIX)).map((entry) => [
    entry.operation.slice(RPC_PREFIX.length),
    entry.reason,
  ]),
);

/**
 * Parameter names that look like a selector, a path, a secret, a command or a caller identity.
 * Selectors include anything named for a runtime, an environment, an address or a pairing, and
 * paths anything named for a file name or a home folder.
 */
const CANDIDATE_NAMES = [
  RPC_MACHINE_NAME_PATTERN,
  RPC_REMOTE_NAME_PATTERN,
  /(path|paths|dir|directory|file|files|folder|root|roots|cwd|destination|filename|home)$/i,
  RPC_CALLER_NAME_PATTERN,
  /(token|tokens|secret|secrets|password|apikey|credential|credentials|literalvalue|pairingcode|privatekey|passphrase|cookie|cookies|env|auth|authorization|headers|^key|^code)$/i,
  /(command|commands|cmd|cmdoverrides|commandoverride|script|scripts|hook|hooks|args|argv)$/i,
];

/**
 * Parameters whose names match a candidate pattern but that reach nothing, reviewed at the pin.
 * Each is `method parameter`, with why.
 */
const REVIEWED_NOT_REACHING: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    ["reference.find", "reference.list"].map((method) => [
      `${method} cwd`,
      "only compared with the paths of the workspaces Orca lists, to choose the `current` one; Orca opens nothing there (src/main/runtime/workspaces/references/runtime-reference-catalog.ts:179-213)",
    ]),
  ),
  "botShare.revokePhone deviceId":
    "names one of the calling computer's own phones on this host; Orca ends that phone and no other, and the call reaches no other machine (src/main/runtime/rpc/server/runtime-rpc-bot-share-devices.ts:27-33)",
  ...Object.fromEntries(
    ["clipboard.saveImageAsTempFile", "clipboard.startImageUpload"].map((method) => [
      `${method} connectionId`,
      "any value makes Orca refuse to save the image: SSH hosts are not served here (src/main/window/clipboard/clipboard-image-temp-file.ts:44-46)",
    ]),
  ),
  "desktopBrowserBridge.result error.code":
    "the error code of a failed browser command, passed to the agent that sent it (src/main/runtime/desktop-browser-bridge/desktop-browser-bridge-registry.ts:240-242)",
  "layout.apply command":
    "the layout command, one object chosen by its `type`; its own parameters have rows (src/shared/rpc-contract/workspace-layout/workspace-layout-params.ts:208-249)",
  ...Object.fromEntries(
    [
      "command.file",
      "command.view.file",
      "command.tabs[].view.file",
      "command.renames[].record.file",
      "command.renames[].view.file",
      "command.alsoIn[].renames[].record.file",
      "command.alsoIn[].renames[].view.file",
    ].map((path) => [
      `layout.apply ${path}`,
      "an editor tab's file record; its path, environment and SSH target are rows (src/shared/rpc-contract/workspace-layout/workspace-layout-editor-file-params.ts:6-16)",
    ]),
  ),
  ...Object.fromEntries(
    ["command.renames[].record.fromFilePath", "command.alsoIn[].renames[].record.fromFilePath"].map(
      (path) => [
        `layout.apply ${path}`,
        "matches the editor record kept under a renamed file's old path, to move it; Orca opens no file (src/shared/workspace-layout/editor-tabs/workspace-layout-editor-rekey.ts:125-131)",
      ],
    ),
  ),
  ...Object.fromEntries(
    ["command.creation.forceHostRuntime", "command.tabs[].creation.forceHostRuntime"].map(
      (path) => [
        `layout.apply ${path}`,
        "a switch: the tab's shell runs on this host itself rather than in its project's own runtime on this host; it names no other machine (src/main/workspaces/execution-host/local-project-runtime-resolution.ts:176-181)",
      ],
    ),
  ),
  "layout.apply command.closedPageUrl":
    "the page a closed browser tab showed, kept so that reopening the tab loads it again; the runtime fetches nothing (src/main/runtime/session-tabs/reopen/closed-tab-reopen.ts:51-77)",
  "layout.apply command.expected.executionHostId":
    "a precondition: the rename is refused unless the tab's host equals it (src/shared/workspace-layout/commands/workspace-layout-tab-rename.ts:13-22)",
  "layout.apply command.ratios[].path":
    "a position in the pane split tree such as `first.second`, not a file path (src/shared/rpc-contract/workspace-layout/workspace-layout-ratio-params.ts:6-11)",
  "layout.apply command.root":
    "a pane split tree whose ratios the command sets; it names panes, not a folder (src/shared/rpc-contract/workspace-layout/workspace-layout-ratio-params.ts:26-36)",
  "layout.apply command.records[].connectionId":
    "a precondition: the record's agent resumes only when it equals the workspace's own connection (src/main/runtime/terminal/launch/mobile-terminal-startup.ts:74-81)",
  "layout.apply command.records[].providerSession.key":
    "which kind of id the provider session is, `session_id` or `conversation_id` (src/shared/workspace-session/workspace-session-sleeping-agents.ts:9-20)",
  "layout.reportView viewByWorkspace{}.editorFiles":
    "flags (dirty, untitled, draft version) keyed by the ids of the editor files a window shows; it names no path (src/shared/rpc-contract/workspace-layout/workspace-layout-params.ts:35-53)",
  ...Object.fromEntries(
    ["artifacts.publish", "artifacts.share", "artifacts.update"].map((method) => [
      `${method} fileName`,
      "the name the artifact service records and shows; Orca sends it with the content and opens no file (src/main/artifacts/artifact-cloud-request.ts:17-24)",
    ]),
  ),
  "network.browserTunnel authorityRuntimeId":
    "an identity check: Orca refuses the call unless it equals this runtime's own id (src/main/runtime/rpc/methods/browser/browser-network-tunnel.ts:67-69)",
  "network.browserTunnel executionHost.runtimeId":
    "an identity check: a native or WSL route is refused unless it equals this runtime's own id (src/main/browser/network/execution-routes/browser-network-execution-route.ts:26-35)",
  "workspacePorts.killHost executionHostId":
    "a precondition: Orca refuses unless it equals the host it resolves from `worktree`, and signals only there (src/main/ports/workspace-port-execution-host.ts:53-58)",
  "workspacePorts.probePage host":
    "must be a loopback name; Orca refuses any other before it connects (src/main/ports/workspace-port-page-probe.ts:66-74)",
  "accounts.addClaudeFromConfigDir configDir":
    "accepted and unused: the handler refuses every call (src/main/runtime/rpc/methods/accounts/accounts.ts:238)",
  "accounts.addClaudeFromConfigDir wslDistro":
    "accepted and unused: the handler refuses every call (src/main/runtime/rpc/methods/accounts/accounts.ts:238)",
  "agentSession.find range.from": "the start of the transcript range searched; it names no caller",
  "bots.composio.startSetup from":
    "names where the owner started the setup, for the bot's message; it names no caller",
  "bots.googleSetup.start from":
    "names where the owner started the setup, for the bot's message; it names no caller",
  "bots.tools.add config.headers[].key": "the name of a header; its value is the secret row",
  "bots.tools.add config.env[].key":
    "the name of an environment variable; its value is the secret row",
  "bots.tools.update config.headers[].key": "the name of a header; its value is the secret row",
  "bots.tools.update config.env[].key":
    "the name of an environment variable; its value is the secret row",
  "bots.tools.signIn.start callerLoopbackPort":
    "a port on the caller's own machine that the sign-in's redirect is addressed to; the runtime serves nothing there",
  "bots.chatTree finishedAfter.key": "a paging cursor, not a credential",
  "bots.share.prepare outsideSkills[].key":
    "the opt-in mark of a skill a linked project brings in from outside itself; it names no path (src/shared/bots/bot-share-skill-picks.ts:7)",
  "bots.takeOver takeOver.workspace.computer":
    "the paired computer's name as the owner sees it, for the bot's message; `environment` is the row that reaches it",
  "bots.items.owner.comment skills[].path":
    "recorded with the comment as the skill a held answer names; the handler opens no file (src/shared/bots/bot-item-held-answers.ts:65)",
  "bots.request.outcome onClient":
    "a switch that reads a client ask's outcome instead of a bot request's, from the same store; it names no machine (src/main/runtime/rpc/methods/bots-request-outcome.ts:17)",
  "browser.drag from": "the element the drag starts at; it names no caller",
  "google.calendar.list from": "the start of the date range; it names no caller",
  "google.calendar.suggestTime from": "the start of the date range; it names no caller",
  "google.signIn.start callerLoopbackPort":
    "a port on the caller's own machine that Google's redirect is addressed to; the runtime serves nothing there and waits for the address to be pasted (src/main/google/google-sign-in-run.ts:180)",
  "worktree.set crossStoreParentIsBotHome":
    "a flag saying the cross-store parent is a bot's home folder; it names no path",
  "agentSession.create accountHome":
    "an object; its `path` is a row and `variable` only names which variable it sets",
  "agentSession.ensure accountHome":
    "an object; its `path` is a row and `variable` only names which variable it sets",
  "browser.clientHost.attach authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.attach pageInventory[].authorityRuntimeId":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.attach pageInventory[].executionHostKey":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.commandResult authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.commandResultChunk authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.fileChannel.abort authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.fileChannel.begin authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.fileChannel.read authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.clientHost.fileChannel.write authorityRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.profileClearCookies executorRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "browser.profileClearGoogleCookies executorRuntimeId":
    "compared with this runtime's own id and refused when it differs; it never sends the call elsewhere",
  "git.generateCommitMessage commitMessageDiscoveryHostKey":
    "a key that picks which host's stored model listing and pick the settings use; nothing is reached",
  "git.generatePullRequestFields commitMessageDiscoveryHostKey":
    "a key that picks which host's stored model listing and pick the settings use; nothing is reached",
  "github.uploadAttachment fileName":
    "the name GitHub shows for the staged image the upload id claims; no file is opened by it",
  "linear.issueAddComment context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueAttachLink context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueContext context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueCreate context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueRelationWrite context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueSetState context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.issueUpdateTask context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.resolveCurrentIssue remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "linear.saveIssue context.remote":
    "says the caller runs on another machine, so its working folder is not resolved here; it selects nothing",
  "terminal.create windowTabCreate.creation.forceHostRuntime":
    "pins the new tab to the runtime's own host shell instead of the project's WSL runtime on the same machine; it names no other machine",
  "agentSession.conversationCommand command":
    "an agent conversation command name, such as compact, not a host command",
  "browser.back expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.check expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.clear expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.click expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.clientHost.attach pageInventory[].currentUrl":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.commandResult result.expectedUrlMismatch.actualUrl":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.commandResult result.expectedUrlMismatch.expectedUrl":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.fileChannel.begin documentUrl":
    "the page's address, recorded with the download",
  "browser.clientHost.pageMetadata faviconUrl":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.clientHost.pageMetadata url":
    "reported by the attached browser host as the page's state; the runtime fetches nothing",
  "browser.cookie.delete url": "chooses which cookie is deleted; nothing is fetched",
  "browser.cookie.get url": "chooses which cookies are returned; nothing is fetched",
  "browser.cookie.set path": "a cookie's path attribute, not a file",
  "browser.dblclick expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.dialogAccept expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.dialogDismiss expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.download expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.drag expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.dropFiles expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.eval expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.fill expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.find expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.focus expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.forward expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.goto expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.grab.viewportBridge token":
    "pairs a viewer's overlay messages with its own bridge; not a credential",
  "browser.hover expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.keyboardInsertText expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.keypress expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.keypress key": "a key name, not a secret",
  "browser.mouseClick expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.mouseDown expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.mouseMove expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.mouseUp expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.mouseWheel expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.profileImportFromBrowser supportsPartitionSkippedCookies":
    "says the client can show skipped cookies; not a secret",
  "browser.reload expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.scroll expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.scrollIntoView expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.select expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.selectAll expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.storage.local.clear expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.storage.local.get key": "a storage entry's name, not a secret",
  "browser.storage.local.set expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.storage.local.set key": "a storage entry's name, not a secret",
  "browser.storage.session.clear expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.storage.session.get key": "a storage entry's name, not a secret",
  "browser.storage.session.set expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.storage.session.set key": "a storage entry's name, not a secret",
  "browser.type expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.upload expectUrl":
    "the URL the page must be at before the command acts; it is compared, never loaded",
  "browser.wait url": "a URL pattern the page must reach; nothing is fetched",
  "connector.act args":
    "the bot verb's structured arguments, which Orca Cloud checks and carries out; no command runs and the host opens no file named in them",
  "connector.act args.files":
    "ids of files the caller staged with earlier uploads; the host opens no file",
  "connector.reply pagesAsFiles":
    "only asks Orca to refuse a reply holding a whole HTML page, so the caller resends it as a file; it reaches no file",
  "connector.reply review.comments[].path":
    "a file inside the pull request an inline note is on; the host opens nothing",
  "connector.slackMirror.set on": "turns the chat's Slack mirror on or off; it names no target",
  "computer.hotkey key": "the key or key combination to press, not a secret",
  "computer.pressKey key": "the key or key combination to press, not a secret",
  "files.listAll excludePaths": "a glob that filters names out of the listing",
  "files.open relativePath": "opens a tab; the editor reads the file later through files.read",
  "files.openDiff oldPath": "opens a tab; the editor reads the file later through files.read",
  "files.openDiff relativePath": "opens a tab; the editor reads the file later through files.read",
  "files.readDir after.isDirectory": "a paging cursor flag",
  "files.searchPaths excludePaths": "a glob that filters names out of the listing",
  "folderWorkspace.delete allowFailedArchiveHook":
    "a switch that tolerates a failed hook; it runs nothing itself",
  "folderWorkspace.update updates.deliveredDiffCommentSnapshots[].filePath":
    "stored review data that names a file; nothing is opened",
  "folderWorkspace.update updates.diffCommentsBase[].filePath":
    "stored review data that names a file; nothing is opened",
  "folderWorkspace.update updates.diffCommentsBase[].oldPath":
    "stored review data that names a file; nothing is opened",
  "folderWorkspace.update updates.diffComments[].filePath":
    "stored review data that names a file; nothing is opened",
  "folderWorkspace.update updates.diffComments[].oldPath":
    "stored review data that names a file; nothing is opened",
  "git.history historyToken": "a paging cursor, not a credential",
  "git.remoteFileUrl relativePath": "builds a web URL for the file; nothing is opened",
  "github.addPRReviewComment path": "a file path in the pull request at GitHub, not on disk",
  "github.addPRReviewCommentReply path": "a file path in the pull request at GitHub, not on disk",
  "github.prCheckDetails url": "echoed back in the answer; never fetched",
  "github.prFileContents oldPath": "a file path in the pull request at GitHub, not on disk",
  "github.prFileContents path": "a file path in the pull request at GitHub, not on disk",
  "github.setPRFileViewed path": "a file path in the pull request at GitHub, not on disk",
  "gitlab.addIssueComment projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.addMRComment projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.addMRInlineComment input.oldPath": "a project or file path at GitLab, not on disk",
  "gitlab.addMRInlineComment input.path": "a project or file path at GitLab, not on disk",
  "gitlab.addMRInlineComment projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.jobTrace projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.mergeMR projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.resolveMRDiscussion projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.retryJob projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.updateIssue projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.updateMR projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.updateMRReviewers projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.updateMRState projectRef.path": "a project or file path at GitLab, not on disk",
  "gitlab.workItemByPath path": "a project or file path at GitLab, not on disk",
  "gitlab.workItemDetails projectRef.path": "a project or file path at GitLab, not on disk",
  "google.bot.set basedOn.on": "a switch or the text a comment is anchored to; it names no machine",
  "google.bot.set on": "a switch or the text a comment is anchored to; it names no machine",
  "google.calendar.list pageToken": "a paging cursor, not a credential",
  "google.docs.comment on": "a switch or the text a comment is anchored to; it names no machine",
  "google.drive.list folder":
    "a Drive folder to list or move into, not a path on disk; the move's class already covers its sharing",
  "google.drive.list pageToken": "a paging cursor, not a credential",
  "google.drive.move folder":
    "a Drive folder to list or move into, not a path on disk; the move's class already covers its sharing",
  "google.drive.search pageToken": "a paging cursor, not a credential",
  "google.gmail.search pageToken": "a paging cursor, not a credential",
  "google.sheets.upsert key": "the column that identifies the row, not a secret",
  "jira.addIssueComment key": "a Jira issue key, not a credential",
  "jira.getIssue key": "a Jira issue key, not a credential",
  "jira.getIssueStream key": "a Jira issue key, not a credential",
  "jira.issueComments key": "a Jira issue key, not a credential",
  "jira.issueCommentsStream key": "a Jira issue key, not a credential",
  "jira.listAssignableUsers key": "a Jira issue key, not a credential",
  "jira.listTransitions key": "a Jira issue key, not a credential",
  "jira.lookupIssueSummary key": "a Jira issue key, not a credential",
  "jira.updateIssue key": "a Jira issue key, not a credential",
  "linear.issueAttachLink url": "a link Linear stores on the issue; Orca does not open it",
  "orchestration.ask compatibilityCliCommand": "only text in the hints the reply shows",
  "orchestration.ask compatibilityWindowsCommand": "only text in the hints the reply shows",
  "mcpServers.add workspaces.on":
    "keys of the host's workspaces where the server is on; it names no machine",
  "mcpServers.add config.headers[].key": "the name of a header; its value is the secret row",
  "mcpServers.add config.env[].key":
    "the name of an environment variable; its value is the secret row",
  "mcpServers.update config.headers[].key": "the name of a header; its value is the secret row",
  "mcpServers.update config.env[].key":
    "the name of an environment variable; its value is the secret row",
  "mcpServers.copy key":
    "names a server found in an agent's own MCP file, as mcpServers.discover lists it; not a credential",
  "mcpServers.move key":
    "names a server found in an agent's own MCP file, as mcpServers.discover lists it; not a credential",
  "mcpServers.setWorkspaces workspaces.on":
    "keys of the host's workspaces where the server is on; it names no machine",
  "mcpServers.setWorkspaces base.on":
    "keys of the host's workspaces the client last saw on, to merge with; it names no machine",
  "mcpServers.signIn.start callerLoopbackPort":
    "a port on the caller's own machine that the sign-in's redirect is addressed to; the runtime serves nothing there",
  "orchestration.check compatibilityCliCommand": "only text in the hints the reply shows",
  "orchestration.federationAck settlements[].lifecycle.code":
    "a lifecycle status code the remote runtime reports",
  "plugins.invokeCommand args":
    "the arguments of the plugin command `commandId` names; only the plugin's own code reads them, and running it is already exec",
  "plugins.shot acts[].key": "a key the act presses in the hidden plugin view",
  "plugins.shotEditor acts[].key": "a key the act presses in the hidden plugin view",
  "project.setSecretBinding profile": "a secret provider profile name",
  "project.update updates.config.secretConnectors.awsSecretsManager.localProfile":
    "an AWS profile name",
  "orcad.migration.commitCatalog expectedBlobs[].key":
    "a blob's key, checked against its kind's pattern and compared with the staged set; it names no path (src/main/persistence/migrating-orcad-catalog/blob-transfer/orcad-migration-blob-staging.ts:320-330)",
  "orcad.migration.stageBlobChunk blob.key":
    "a blob's key, checked against its kind's pattern; with the digest it names the staged file inside Orca's own staging folder (src/main/persistence/migrating-orcad-catalog/blob-transfer/orcad-migration-blob-staging.ts:320-330)",
  "host.declareAccount account.computer":
    "the name of the claiming desktop's computer, shown with its account; Orca reaches no machine by it",
  "orcaAccount.signIn.complete redirectUri":
    "sent to Orca Cloud with the code, which honours it only if the code was issued for it; the host does not contact it (src/main/orca-profiles/orca-server-sign-in-run.ts:121-130)",
  "pairing.createOffer address":
    "the address written into the offer for the new device to dial; the runtime does not contact it (src/main/runtime/rpc/server/pairing/pairing-offer-requests.ts:81-88)",
  "session.tabs.createTerminal resumeProviderSession.key":
    "names which provider field holds the session id, such as session_id",
  "session.tabs.openFile oldPath":
    "opens a tab; the editor reads the file later through files.read",
  "session.tabs.openFile relativePath":
    "opens a tab; the editor reads the file later through files.read",
  "session.tabs.updatePaneLayout root": "the root of a pane layout tree, not a path",
  "terminal.ackOutput streamToken":
    "a cursor into the caller's own output stream, not a credential",
  "terminal.adoptOrphans topology.tabs[].root": "the root of a pane layout tree, not a path",
  "terminal.create resumeProviderSession.key":
    "names which provider field holds the session id, such as session_id",
  "terminal.ensureAgentSession providerSession.key":
    "names which provider field holds the session id, such as session_id",
  "terminal.split inheritCwd": "an object; its fallback is the folder the split terminal starts in",
  "terminal.subscribe resume.streamToken":
    "a cursor into the caller's own output stream, not a credential",
  "webhooks.check filters.where[].path": "a path into a call's JSON payload, not a file",
  "worktree.rm allowFailedArchiveHook":
    "a switch that tolerates a failed hook; it runs nothing itself",
  "worktree.set deliveredDiffCommentSnapshots[].filePath":
    "stored review data that names a file; nothing is opened",
  "worktree.set diffCommentsBase[].filePath":
    "stored review data that names a file; nothing is opened",
  "worktree.set diffCommentsBase[].oldPath":
    "stored review data that names a file; nothing is opened",
  "worktree.set diffComments[].filePath": "stored review data that names a file; nothing is opened",
  "worktree.set diffComments[].oldPath": "stored review data that names a file; nothing is opened",
  "worktree.set mobileDiffReview.files": "stored review state keyed by file; nothing is opened",
  "worktree.set mobileDiffReview.files{}.filePath":
    "stored review data that names a file; nothing is opened",
  "worktree.set mobileDiffReview.files{}.key":
    "stored review state keyed by file; nothing is opened",
  "worktree.set mobileDiffReview.files{}.oldPath":
    "stored review data that names a file; nothing is opened",
  "sidebarInputs.read pageToken":
    "a page cursor the feed issued; an unknown one only restarts the read from the beginning (src/main/runtime/sidebar-inputs/feed/sidebar-inputs-feed.ts:128-129)",
  "skills.delete target.projectRuntime.repair.preferredRuntime.distro":
    "a repair-required project runtime is refused before its distro is used (src/main/skills/discovery/skill-discovery-target.ts:64-68)",
  "skills.discover projectRuntime.repair.preferredRuntime.distro":
    "a repair-required project runtime is refused before its distro is used (src/main/skills/discovery/skill-discovery-target.ts:64-68)",
  "skills.previewDelete target.projectRuntime.repair.preferredRuntime.distro":
    "a repair-required project runtime is refused before its distro is used (src/main/skills/discovery/skill-discovery-target.ts:64-68)",
  "skills.share target.projectRuntime.repair.preferredRuntime.distro":
    "a repair-required project runtime is refused before its distro is used (src/main/skills/discovery/skill-discovery-target.ts:64-68)",
  "skills.install ingress.path":
    "a local-file package is refused: no runtime caller sets allowTrustedLocalFile (src/main/skills/install/skill-install-request.ts:69)",
  "skills.installBundle ingress.path":
    "a local-file package is refused: no runtime caller sets allowTrustedLocalFile (src/main/skills/install/skill-bundle-install-request.ts:66)",
  "skills.install destination.executionTarget.connectionId":
    "an SSH destination is refused before the id is used (src/main/skills/install/skill-install-destinations.ts:73-75)",
  "skills.installBundle destination.executionTarget.connectionId":
    "an SSH destination is refused before the id is used (src/main/skills/install/skill-install-destinations.ts:73-75)",
  "skills.previewInstall destination.executionTarget.connectionId":
    "an SSH destination is refused before the id is used (src/main/skills/install/skill-install-destinations.ts:73-75)",
  "skills.removeInstall destination.executionTarget.connectionId":
    "an SSH destination is refused before the id is used (src/main/skills/install/skill-install-destinations.ts:73-75)",
  "automation.create on[].from":
    "a filter on the senders whose mail starts a run; it names no host or path",
  "automation.create on[].where[].path": "a path into a webhook call's JSON payload, not a file",
  "automation.update updates.on[].from":
    "a filter on the senders whose mail starts a run; it names no host or path",
  "automation.update updates.on[].where[].path":
    "a path into a webhook call's JSON payload, not a file",
  "ui.set automationHostFilter.hostKey":
    "a field each pairing keeps for itself: ui.set drops it before saving (src/shared/remote-runtime/pairing/pairing-local-ui-fields.ts:3-62)",
  "ui.set browserDefaultUrl":
    "the page a new tab of the desktop's browser opens; the runtime does not fetch it",
  "ui.set manualRepoOrder[].hostId":
    "a field each pairing keeps for itself: ui.set drops it before saving (src/shared/remote-runtime/pairing/pairing-local-ui-fields.ts:3-62)",
  "ui.set workspaceCleanup.dismissals{}.executionHostId":
    "saved with a cleanup suggestion the desktop dismissed; the runtime does not act on it",
  "ui.setCollapsed key": "a sidebar group's key, saved in the collapsed-group list",
};

/**
 * Every boolean and enum parameter of a method classed `read`, reviewed at the pin: none raises
 * the method's class. A switch that would is a row in the table instead, and its method is not
 * `read`.
 */
const REVIEWED_READ_SWITCHES: Readonly<Record<string, readonly string[]>> = {
  "agent.list": ["state"],
  "agentSession.find": ["firstOnly", "foldSearchVariants"],
  "agentSession.history": ["direction"],
  "agentSession.subscribe": ["capabilities.liveTextViewer.shown"],
  "agentSession.subscribeTurnCompletions": ["includePrompts"],
  "aiVault.listSessions": ["includeAntigravityIdeSessions", "unlimited", "force", "scopeOnly"],
  "automation.runs": ["preview"],
  "bots.chats": ["all"],
  "bots.items.list": ["all", "here", "everyone"],
  "bots.items.owner.list": ["everyone", "summary", "closedOnly"],
  "bots.items.owner.show": ["newest"],
  "bots.request.outcome": ["onClient"],
  "files.listAll": ["includeIgnored", "followSymlinks"],
  "files.readDir": ["followSymlinks", "after.isDirectory"],
  "files.readDocPreviewChunk": ["media"],
  "files.search": ["caseSensitive", "wholeWord", "useRegex"],
  "files.searchPaths": ["allowLegacyIncludeIgnored", "includeIgnored", "followSymlinks"],
  "files.stat": ["followSymlinks"],
  "files.watch": ["batchCadence"],
  "git.branchDiff": ["encoding.fileEncoding", "encoding.guessFileEncoding"],
  "git.commitDiff": ["encoding.fileEncoding", "encoding.guessFileEncoding"],
  "git.diff": [
    "staged",
    "compareAgainstHead",
    "encoding.fileEncoding",
    "encoding.guessFileEncoding",
  ],
  "git.history": ["branchOnly", "branchListOnly"],
  "git.status": [
    "includeIgnored",
    "includeLineStats",
    "bypassEffectiveUpstreamNegativeCache",
    "reuseLineStats",
  ],
  "git.submoduleStatus": ["area"],
  "git.taskFolderMemberDiff": ["untracked"],
  "git.upstreamStatus": ["pushTarget.remoteCreated"],
  "github.listBindableAccounts": ["refreshCapability"],
  "github.listWorkItems": ["noCache"],
  "github.prChecks": ["noCache", "userRefresh"],
  "github.prFileContents": ["status"],
  "github.project.listViews": ["ownerType"],
  "github.project.viewTable": ["ownerType"],
  "github.rateLimit": ["force"],
  "github.repoIssueSource": ["preference"],
  "github.workItem": ["type"],
  "github.workItemByOwnerRepo": ["type", "preview"],
  "gitlab.listMRs": ["state", "involvement"],
  "gitlab.listWorkItems": ["state"],
  "jira.getIssue": ["strict"],
  "jira.getIssueStream": ["strict"],
  "jira.issueComments": ["strict"],
  "jira.issueCommentsStream": ["strict"],
  "jira.listAssignableUsers": ["strict"],
  "jira.listCreateFields": ["strict"],
  "jira.listIssueTypes": ["strict"],
  "jira.listIssues": ["filter", "strict", "filters.currentSprint"],
  "jira.listPriorities": ["strict"],
  "jira.listProjects": ["strict"],
  "jira.listTransitions": ["strict"],
  "jira.lookupIssueSummary": ["strict"],
  "jira.searchIssues": ["strict"],
  "jira.testConnection": ["strict"],
  "linear.agentIssueList": ["filter"],
  "linear.getCustomView": ["model", "force"],
  "linear.getProject": ["force"],
  "linear.listCustomViewIssues": ["force"],
  "linear.listCustomViewProjects": ["force"],
  "linear.listCustomViews": ["model", "force"],
  "linear.listIssues": ["orderBy", "includeArchived", "filter"],
  "linear.listProjectIssues": ["force"],
  "linear.listProjects": ["force"],
  "linear.mcpListIssues": ["orderBy", "includeArchived"],
  "markdown.readTab": ["notifyClients", "navigation", "intent"],
  "notifications.getMissedSince": ["includeDesktopSuppressed"],
  "notifications.subscribe": ["includeDesktopSuppressed"],
  "orchestration.dispatchShow": ["preamble", "devMode"],
  "orchestration.federationFleetSnapshot": ["includeModelWait"],
  "orchestration.federationPull": ["replayUnacknowledged"],
  "orchestration.federationReadOutput": ["source"],
  "orchestration.gateList": ["status"],
  "orchestration.runShow": ["removed"],
  "orchestration.taskList": ["status", "ready", "brief"],
  "orchestration.workerDockSubscribe": ["includeRows", "currentOnly"],
  "orchestration.workerRead": ["source"],
  "preflight.check": ["force"],
  "preflight.installedAgents": ["configuredWindowsRuntime"],
  "reference.find": ["includeArchived"],
  "terminal.inspectProcess": ["scanChildProcesses"],
  "terminal.read": ["screen"],
  "terminal.resolveActive": ["requireUnambiguous"],
  "webhooks.check": ["filters.where[].op"],
  "workspaceCleanup.preview": [
    "rules.botWorkspaces.enabled",
    "rules.merged.enabled",
    "rules.unchanged.enabled",
    "rules.inactive.enabled",
    "rules.inactive.action",
    "rules.automationRuns.enabled",
    "rules.orchestrationWorkers.enabled",
    "rules.keepWhen",
    "repoOverride.policy.rules.botWorkspaces.enabled",
    "repoOverride.policy.rules.merged.enabled",
    "repoOverride.policy.rules.unchanged.enabled",
    "repoOverride.policy.rules.inactive.enabled",
    "repoOverride.policy.rules.inactive.action",
    "repoOverride.policy.rules.automationRuns.enabled",
    "repoOverride.policy.rules.orchestrationWorkers.enabled",
    "repoOverride.policy.rules.keepWhen",
  ],
  "workspaceCleanup.scan": ["includeAllWorkspaces", "refreshActivity"],
  "worktree.detectedList": ["acceptRepoCatalogKind"],
  "worktree.listRetiredNames": ["acceptRepoCatalogKind"],
  "worktree.ps": ["acceptRowDelta", "supportsWorktreeVisibilitySourceDefaults", "includeAgentWait"],
  "worktree.resolveCallerParent": ["cwdParentAmbiguous"],
  "worktree.show": ["matchFolderWorkspaces"],
};

/**
 * Every list of free strings (no enum, no constant) in a parameter of a method classed `read`, at
 * any depth, that has no row: where Orca sends the elements, with the handler line that shows it.
 * A list whose elements reach another program's command line, a path, an address or a query
 * language unguarded is a row in the table instead, and its method is not `read`.
 */
const REVIEWED_READ_STRING_LISTS: Readonly<Record<string, string>> = {
  "agentCliUpdate.check agents":
    "kept only when each is one of Orca's known update agents: src/main/agent-cli-update/agent-cli-update-service.ts:173-176",
  "agentSession.createSupport resumeFrom.closingPaneKeys":
    "compared as a set with the live terminal writers of the session: src/main/runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create-handler.ts:217-222; src/main/runtime/agent-session/lifecycle/structured-agent-cli-writers.ts:25-27",
  "agentSession.earlierOperations operationIds":
    "looked up in the session's recorded sends: src/main/runtime/rpc/methods/structured-sessions/history/structured-agent-session-send-recorded.ts:47-52",
  "agentSession.restartResumable sessionIds":
    "never read: the handler ignores its parameters: src/main/runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-restart-resume.ts:30-34",
  "bots.chats.own botIds":
    "filters the bots whose own side-chat work is read: src/main/runtime/rpc/methods/bots-chat-tree.ts:88-93",
  "bots.items.owner.list chatIds":
    "filters the owner's items by chat in the item store: src/main/runtime/rpc/methods/bots-items-owner-methods.ts:61-68",
  "bots.items.owner.list uids":
    "filters the owner's items by id in the item store: src/main/runtime/rpc/methods/bots-items-owner-methods.ts:77-83",
  "files.listAll excludePaths":
    "each kept only as a path inside the root, then escaped into the value of an rg `--glob !/…`, never an option of its own: src/shared/quick-open/quick-open-filter.ts:69-91,171-175; src/main/ipc/filesystem/search/filesystem-list-files.ts:67-72",
  "files.searchPaths excludePaths":
    "each kept only as a path inside the root and matched as a prefix of a listed path: src/main/runtime/files/search/file-search.ts:156-163; src/main/ipc/filesystem/search/filesystem-search-file-paths.ts:74; src/shared/quick-open/quick-open-filter.ts:69-91",
  "git.history refs":
    "each must be a full branch or tag ref name and is used only when the repository lists it; Git gets the resolved revisions on stdin: src/shared/git/history/git-history-revisions.ts:11-18; src/shared/git/history/git-history-execution.ts:153-154,207-217,255-258",
  "github.project.listAssignableUsersBySlug seedLogins":
    "only added to the answer's user list, never sent: src/main/github/project-view/repository-field-options.ts:105-111",
  "google.calendar.suggestTime with":
    "each email becomes `items[].id` in the JSON body sent to Google's fixed free/busy address: src/main/google/google-calendar-free-time.ts:65,103-108",
  "jira.listIssues filters.statuses":
    "each name enters the search's JQL as a double-quoted literal with backslash and quote escaped, and JQL here only searches: src/shared/jira/jira-preset-jql.ts:21-24; src/shared/jira/jira-quick-filters.ts:8-20",
  "layout.subscribe workspaces":
    "filters which workspaces' layouts the stream sends: src/main/runtime/rpc/methods/workspace-layout/workspace-layout.ts:44-46",
  "linear.listIssues attributeFilter.labelIds":
    "go into the issue filter object, sent as a GraphQL variable, never into the query text: src/main/linear/issues/issue-list-filter.ts:59-62; src/main/linear/issues/linear-issue-query-support.ts:161",
  "linear.listIssues attributeFilter.stateIds":
    "go into the issue filter object, sent as a GraphQL variable, never into the query text: src/main/linear/issues/issue-list-filter.ts:46-48; src/main/linear/issues/linear-issue-query-support.ts:161",
  "notifications.pushCoverage tokenDigests":
    "intersected with the digests of registered push tokens whose burst slot is held: src/main/runtime/push/push-burst-slots.ts:61-77",
  "orchestration.federationFleetSnapshot dispatchIds":
    "each looked up as one of this runtime's dispatches; a local-only method: src/main/runtime/orchestration/legacy-remote/federation-control.ts:28-33",
  "orchestration.partyLocation messageIds":
    "each looked up as a message in the orchestration database; a local-only method: src/main/runtime/rpc/methods/orchestration/caller-show.ts:46,115-117",
  "sidebarInputs.repoIcons ids":
    "matched to the current repos, whose stored icons are read: src/main/runtime/rpc/methods/sidebar-inputs/sidebar-repo-icons.ts:11; src/main/runtime/sidebar-inputs/repo-icons/repo-icon-data-urls.ts:66-69,83-107",
  "skills.planBundledOrca force":
    "compared only, as path keys, with the planned target paths; never opened: src/main/skills/bundled-skill-install/bundled-skill-plan.ts:99,189,250",
  "skills.planBundledOrca names":
    "each must match the schema's skill-name pattern and name a bundled skill: src/main/skills/bundled-skill-install/bundled-skill-plan.ts:309-330",
  "webhooks.check filters.pick":
    "field paths into a fetched call, each checked against forbidden segments, matched in memory: src/main/webhooks/webhook-call-inspection.ts:44-64; cloud/packages/connector-contract/src/webhook-matcher.ts:55-72",
  "webhooks.check filters.where[].values":
    "compared in memory, by equality or containment, with fields of calls the host fetched: src/main/webhooks/webhook-call-inspection.ts:44-64; cloud/packages/connector-contract/src/webhook-matcher.ts:103-115",
  "workspaceCleanup.scan skipGitWorktreeIds":
    "compared with the ids of the workspaces Git lists, whose Git reads are then skipped: src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts:99,274",
  "workspaceCleanup.scan worktreeIds":
    "each parsed for its repository id, which picks among registered repositories; a workspace is scanned only when the id of one Git lists there equals it, and the pull-request backfill filters the same way: src/main/ipc/workspace-cleanup/workspace-cleanup-scan-targets.ts:11-27; src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts:64-74; src/main/ipc/workspace-cleanup/workspace-cleanup-worktree-listing.ts:186-198; src/main/runtime/construction/runtime-repository-command-state.ts:145-165",
};

/** Each class's rank for tier purposes: a tier that allows one class of a rank allows them all. */
const TIER_RANK: Readonly<Record<OperationClass, number>> = {
  read: 0,
  message: 1,
  write: 2,
  exec: 2,
  admin: 2,
  self: 2,
  destructive: 3,
};

/** One JSON Schema object, as the generated catalog holds it. */
type Schema = Readonly<Record<string, unknown>>;

/** The value as a schema object, or `undefined`. */
function asSchema(value: unknown): Schema | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Schema)
    : undefined;
}

/** The schemas nested in a schema without a property name, with the prefix each one adds. */
function nestedSchemas(schema: Schema, prefix: string): readonly [unknown, string][] {
  const branches = ["anyOf", "oneOf", "allOf"].flatMap((key) => {
    const value = schema[key];
    return Array.isArray(value) ? value.map((branch): [unknown, string] => [branch, prefix]) : [];
  });
  const items: [unknown, string][] = schema.items ? [[schema.items, `${prefix}[]`]] : [];
  const map: [unknown, string][] = asSchema(schema.additionalProperties)
    ? [[schema.additionalProperties, `${prefix}{}`]]
    : [];
  return [...branches, ...items, ...map];
}

/** Every property in a schema, as `[path, schema]`, with `.`, `[]` and `{}` as in the table. */
function schemaEntries(value: unknown, prefix = ""): [string, Schema][] {
  const schema = asSchema(value);
  if (!schema) {
    return [];
  }
  const properties = Object.entries(asSchema(schema.properties) ?? {});
  const named = properties.flatMap(([name, child]): [string, Schema][] => {
    const path = prefix ? `${prefix}.${name}` : name;
    return [[path, asSchema(child) ?? {}], ...schemaEntries(child, path)];
  });
  const nested = nestedSchemas(schema, prefix).flatMap(([child, path]) =>
    schemaEntries(child, path),
  );
  return [...named, ...nested];
}

/** A method's parameter entries, or none when Orca declares no schema. */
function methodEntries(method: string): [string, Schema][] {
  const params = catalog.findMethod(method)?.params;
  return params?.kind === "schema" ? schemaEntries(params.jsonSchema) : [];
}

/** A property path's last name, without `[]` or `{}`. */
function leafName(path: string): string {
  return (path.split(".").at(-1) ?? path).replace(/\[\]|\{\}/g, "");
}

/**
 * True when the schema is a boolean or a fixed set of values, alone or with null: `type` may list
 * `boolean`, and every non-null branch of an `anyOf` may be a switch or a single constant.
 */
function isSwitch(schema: Schema): boolean {
  const types: unknown[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes("boolean") || Array.isArray(schema.enum)) {
    return true;
  }
  const branches = Array.isArray(schema.anyOf) ? schema.anyOf.map(asSchema) : [];
  const choices = branches.filter((branch) => branch?.type !== "null");
  return (
    choices.length > 0 &&
    choices.every((branch) => branch !== undefined && ("const" in branch || isSwitch(branch)))
  );
}

/** The types a schema declares, as a list. */
function typesOf(schema: Schema): unknown[] {
  return Array.isArray(schema.type) ? schema.type : [schema.type];
}

/** The branches of a union schema. */
function unionBranches(schema: Schema): Schema[] {
  return ["anyOf", "oneOf"].flatMap((key) => {
    const value = schema[key];
    const branches: unknown[] = Array.isArray(value) ? value : [];
    return branches.map(asSchema).filter((branch): branch is Schema => branch !== undefined);
  });
}

/** True when the schema is a string with no fixed set of values, alone or in a union. */
function isFreeString(schema: Schema): boolean {
  const isFixed = Array.isArray(schema.enum) || "const" in schema;
  return (
    (typesOf(schema).includes("string") && !isFixed) || unionBranches(schema).some(isFreeString)
  );
}

/** True when the schema itself is a list whose items are free strings. */
function isStringList(schema: Schema): boolean {
  return typesOf(schema).includes("array") && isFreeString(asSchema(schema.items) ?? {});
}

/** Every path under a schema, at any depth and inside lists, maps and unions, that is a list of free strings. */
function stringListPaths(value: unknown, path = ""): string[] {
  const schema = asSchema(value);
  if (!schema) {
    return [];
  }
  const own = path && isStringList(schema) ? [path] : [];
  const properties = Object.entries(asSchema(schema.properties) ?? {}).flatMap(([name, child]) =>
    stringListPaths(child, path ? `${path}.${name}` : name),
  );
  const nested = nestedSchemas(schema, path).flatMap(([child, childPath]) =>
    stringListPaths(child, childPath),
  );
  return [...own, ...properties, ...nested];
}

/** Every list of free strings in a parameter of a method classed `read`, as keys. */
function readStringListKeys(): string[] {
  return [...CLASSES]
    .filter(([, operationClass]) => operationClass === "read")
    .flatMap(([method]) => {
      const params = catalog.findMethod(method)?.params;
      const paths = params?.kind === "schema" ? stringListPaths(params.jsonSchema) : [];
      return [...new Set(paths)].map((path) => keyOf(method, path));
    });
}

/** `method parameter`, the key both reviewed lists use. */
function keyOf(method: string, parameter: string): string {
  return `${method} ${parameter}`;
}

/** Every candidate parameter of every classified method. */
function candidateKeys(): string[] {
  return [...CLASSES.keys()].flatMap((method) =>
    [...new Set(methodEntries(method).map(([path]) => path))]
      .filter((path) => !(leafName(path) in COMMON_SELECTORS))
      .filter((path) => CANDIDATE_NAMES.some((pattern) => pattern.test(leafName(path))))
      .map((path) => keyOf(method, path)),
  );
}

/** The class of a row's method. */
function classOf(row: RpcParameterReach): OperationClass | undefined {
  return CLASSES.get(row.method);
}

/** The rows that match, as keys, for a readable failure. */
function keysWhere(predicate: (row: RpcParameterReach) => boolean): string[] {
  return RPC_PARAMETER_REACH.filter(predicate).map((row) => keyOf(row.method, row.parameter));
}

describe("RPC_PARAMETER_REACH", () => {
  it("names only classified methods and parameters they take", () => {
    const unknown = keysWhere(
      (row) => !methodEntries(row.method).some(([path]) => path === row.parameter) || !classOf(row),
    );

    expect(unknown).toEqual([]);
  });

  it("lists each parameter once", () => {
    const keys = RPC_PARAMETER_REACH.map((row) => keyOf(row.method, row.parameter));

    expect(new Set(keys).size).toBe(keys.length);
  });

  it("covers every candidate parameter of a classified method, as a row or reviewed", () => {
    const candidates = candidateKeys();
    const listed = new Set(keysWhere(() => true));

    const unreviewed = candidates.filter(
      (key) => !listed.has(key) && !(key in REVIEWED_NOT_REACHING),
    );
    const stale = Object.keys(REVIEWED_NOT_REACHING).filter((key) => !candidates.includes(key));
    const both = Object.keys(REVIEWED_NOT_REACHING).filter((key) => listed.has(key));

    expect(unreviewed).toEqual([]);
    expect(stale).toEqual([]);
    expect(both).toEqual([]);
  });

  it("gives every row a source in the Orca repository", () => {
    expect(keysWhere((row) => !row.source.startsWith("src/"))).toEqual([]);
  });

  it("keeps a method that writes a path or starts a process in it off read", () => {
    const offending = keysWhere(
      (row) => (row.access === "write" || row.access === "run-in") && classOf(row) === "read",
    );

    expect(offending).toEqual([]);
  });

  it("keeps a method that opens a host path off read", () => {
    const hostScopes = new Set(["host", "ssh-host"]);

    const offending = keysWhere(
      (row) => hostScopes.has(row.scope ?? "") && row.access !== "probe" && classOf(row) === "read",
    );

    expect(offending).toEqual([]);
  });

  it("keeps a method that reaches another machine off read", () => {
    const offending = keysWhere(
      (row) => row.selector === "other-machine" && classOf(row) === "read",
    );

    expect(offending).toEqual([]);
  });

  it("keeps a method that takes a secret off read, unless the secret only says who the caller is", () => {
    const offending = keysWhere(
      (row) => row.kind === "secret" && row.callerOnly !== true && classOf(row) === "read",
    );

    expect(offending).toEqual([]);
  });

  it("marks only secrets as saying who the caller is", () => {
    expect(keysWhere((row) => row.callerOnly === true && row.kind !== "secret")).toEqual([]);
  });

  it("records the caller field Orca declares on every classified orchestration method", () => {
    const declared = catalog.methods
      .filter((method) => CLASSES.has(method.name))
      .flatMap((method) =>
        [method.orchestrationAccess?.caller, method.orchestrationAccess?.callerPane]
          .filter((field) => field !== undefined)
          .map((field) => keyOf(method.name, field)),
      );
    const callers = new Set(keysWhere((row) => row.kind === "caller"));

    expect(declared.filter((key) => !callers.has(key))).toEqual([]);
  });

  it("says in the reason that a caller parameter can name any caller", () => {
    const silent = keysWhere((row) => {
      const reason = REASONS.get(row.method) ?? "";
      const named = reason.includes(`\`${leafName(row.parameter)}\``);
      return row.kind === "caller" && !(named && reason.includes("can name any"));
    });

    expect(silent).toEqual([]);
  });

  it("classes a method that runs a caller-named command as exec, admin or destructive", () => {
    const running = new Set<OperationClass>(["exec", "admin", "destructive"]);

    const offending = keysWhere(
      (row) => row.kind === "command" && !running.has(classOf(row) ?? "read"),
    );

    expect(offending).toEqual([]);
  });

  it("classes a method at least as high as each of its switches", () => {
    const offending = keysWhere(
      (row) =>
        row.raisesTo !== undefined && TIER_RANK[classOf(row) ?? "read"] < TIER_RANK[row.raisesTo],
    );

    expect(offending).toEqual([]);
  });

  it("classes a write through a link that can leave the worktree as exec or destructive", () => {
    const offending = keysWhere(
      (row) =>
        row.access === "write" &&
        PATH_SCOPES[row.scope ?? "host"].links === "followed" &&
        classOf(row) !== "exec" &&
        classOf(row) !== "destructive",
    );

    expect(offending).toEqual([]);
  });

  it("says whether a relative path refuses `..` and follows links, with a source", () => {
    const relative = Object.values(PATH_SCOPES).filter((scope) => scope.absoluteRefused);

    expect(relative.every((scope) => scope.parentRefused && scope.source.startsWith("src/"))).toBe(
      true,
    );
  });
});

describe("REVIEWED_READ_SWITCHES", () => {
  it("lists every boolean and enum parameter of a method classed read", () => {
    const found = Object.fromEntries(
      [...CLASSES]
        .filter(([, operationClass]) => operationClass === "read")
        .map(([method]) => [
          method,
          [
            ...new Set(
              methodEntries(method)
                .filter(([, schema]) => isSwitch(schema))
                .map(([path]) => path),
            ),
          ],
        ])
        .filter(([, paths]) => paths.length > 0),
    );

    expect(found).toEqual(REVIEWED_READ_SWITCHES);
  });
});

describe("REVIEWED_READ_STRING_LISTS", () => {
  it("lists every list of free strings in a parameter of a method classed read that has no row", () => {
    const rows = new Set(RPC_PARAMETER_REACH.map((row) => keyOf(row.method, row.parameter)));

    const found = readStringListKeys().filter((key) => !rows.has(key));

    expect(found.sort()).toEqual(Object.keys(REVIEWED_READ_STRING_LISTS).sort());
  });

  it("says where each list's elements go, with an Orca source line", () => {
    const unsourced = Object.entries(REVIEWED_READ_STRING_LISTS).filter(
      ([, note]) => !/: (src|cloud)\/\S+\.ts:\d/.test(note),
    );

    expect(unsourced).toEqual([]);
  });
});

describe("COMMON_SELECTORS", () => {
  it("names parameters that classified methods take", () => {
    const taken = new Set(
      [...CLASSES.keys()].flatMap((method) => methodEntries(method).map(([path]) => path)),
    );

    expect(Object.keys(COMMON_SELECTORS).filter((name) => !taken.has(name))).toEqual([]);
  });
});

describe("findParameterReach", () => {
  it("finds the rows of one method", () => {
    const rows = findParameterReach("git.push");

    expect(rows.map((row) => row.parameter)).toContain("forceWithLease");
    expect(rows.every((row) => row.method === "git.push")).toBe(true);
  });

  it("finds no rows for a method without any", () => {
    expect(findParameterReach("status.get")).toEqual([]);
  });
});
