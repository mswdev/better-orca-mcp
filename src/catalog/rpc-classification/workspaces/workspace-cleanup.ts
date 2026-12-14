import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of workspace cleanup (`workspaceCleanup`): the scan that finds workspaces to clean up, the preview, the run that removes them, and the reports and disk-usage reads around it. */
export const RPC_WORKSPACE_CLEANUP_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:workspaceCleanup.codexHistoryDiskUsage", "write", {
    reason:
      "Reports how much disk Codex's history takes on the host, from a walk of Codex's own homes and Orca's Codex account homes in a worker thread; a walk from the last five minutes is reused. It is not a read: with `consumerId` the caller's wait is registered under that name and its connection, and a second call or a release under the same name and connection ends the first wait; once no wait is left the walk stops and its readers get an error. Without `consumerId` nothing can stop the walk.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:84",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:14-55",
      "src/main/codex/history/disk-usage/codex-history-disk-usage.ts:96-152",
      "src/main/codex/history/disk-usage/codex-history-disk-usage-reader.ts",
      "src/main/codex/history/cleanup/codex-host-rollout-homes.ts:89-105",
      "src/main/runtime/client/runtime-subscription-registry.ts:36-54",
    ),
  }),
  entry("rpc:workspaceCleanup.getCachedScan", "read", {
    reason:
      "Returns the host's last saved cleanup scan, a file in Orca's profile folder that streamed and desktop scans write and workspace removals trim; clients show it until a fresh scan arrives. It changes nothing.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:92",
      "src/main/workspaces/cleanup/workspace-cleanup-scan-snapshot.ts:87-97",
    ),
  }),
  entry("rpc:workspaceCleanup.orcaChatHistoryDiskUsage", "read", {
    reason:
      "Reports the size of Orca's own chat-history database files in its profile folder; it changes nothing.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:91",
      "src/main/workspaces/cleanup/chat-history/orca-chat-history-disk-usage.ts:34-43",
    ),
  }),
  entry("rpc:workspaceCleanup.preview", "read", {
    reason:
      "Shows what a cleanup run would remove now, removing nothing; `rules` and `repoOverride` are evaluated in place of the saved rules and are not saved. It runs the cleanup scan's Git reads on every project and reads Orca's bot and automation stores; the Git listing may refresh Orca's in-memory worktree listing, without pruning. On first use it starts the host's cleanup runner earlier than Orca would at launch. On Windows a project inside WSL is listed by running Git in its distro, which starts it if it is stopped; it starts no distro but those holding the projects it reads.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:61",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:129-153",
      "src/main/workspaces/cleanup/workspace-cleanup-enabled-rules.ts:73-112,246-265",
      "src/main/workspaces/cleanup/workspace-cleanup-run-evidence.ts:93",
      "src/main/workspaces/cleanup/workspace-cleanup-runner-registry.ts:39-54",
      "src/main/ipc/worktrees/listing/detected-worktree-scan-cache.ts:163-200",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-worktree-listing.ts:46-104",
      "src/main/git/command-runner/host-routing/local-git-runtime-route.ts:88-115",
    ),
  }),
  entry("rpc:workspaceCleanup.releaseCodexHistoryDiskUsage", "write", {
    reason:
      "Ends the caller's wait for the Codex history size, named by `consumerId` and its connection; once no wait is left the host stops the walk and its readers get an error. Orca checks only that the name and connection match, so it can end another wait made under them.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:98",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:14-16,98-106",
      "src/main/codex/history/disk-usage/codex-history-disk-usage-reader.ts",
    ),
  }),
  entry("rpc:workspaceCleanup.report", "write", {
    reason:
      "Returns the host's cleanup run history from Orca's run-history file, whether a run is going and when the next is due. On first use it starts the host's cleanup runner, which Orca starts itself shortly after launch, earlier; it runs nothing until its own schedule. When a run is going it notes that a client saw it, so Orca announces that run's end to clients.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:77",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:82-104,155-171,312-322",
      "src/main/workspaces/cleanup/workspace-cleanup-runner-registry.ts:39-54",
      "src/main/core-desktop/desktop-core-deferred-maintenance.ts:24-56",
      "src/main/workspaces/cleanup/workspace-cleanup-run-history.ts:49-54",
    ),
  }),
  entry("rpc:workspaceCleanup.reportUnsavedEditors", "write", {
    reason:
      "Records which workspaces the caller's window holds unsaved editor buffers in, until its connection closes. A cleanup run keeps every workspace any client reported, so a caller can keep any workspace from removal. A report under the same connection and `reporterId` replaces the earlier one.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:108",
      "src/main/workspaces/cleanup/workspace-cleanup-client-unsaved-editors.ts:1-45",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:108-118",
    ),
  }),
  entry("rpc:workspaceCleanup.runNow", "destructive", {
    reason:
      "Starts a cleanup run now, or joins one already going. It rechecks and then removes or archives every workspace the saved cleanup rules mark: removal deletes the checkout (never forced, so Git still refuses a dirty one), and archiving keeps the branch. When its sweep is due it also deletes the Orca chats and agent transcripts of removed workspaces that settings say to delete. `trigger` only labels the run.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:69",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:119-127,268-329",
      "src/main/workspaces/cleanup/workspace-cleanup-removal-step.ts:171-300",
      "src/main/workspaces/cleanup/workspace-cleanup-checked-deletion.ts:88-200",
      "src/main/workspaces/cleanup/chat-history/chat-history-sweep-schedule.ts:94-125",
    ),
  }),
  entry("rpc:workspaceCleanup.scan", "read", {
    reason:
      "Scans workspaces for cleanup candidates: Git reads on every project, or on the workspaces `worktreeIds` names, plus Orca's bot and automation stores; `skipGitWorktreeIds`, `includeAllWorkspaces` and `refreshActivity` only narrow, widen or refresh what is read. It saves no scan (workspaceCleanup.scanStream does). The Git listing may refresh Orca's in-memory worktree listing, without pruning, and on a headless host it first refreshes the saved pull-request cache with GitHub's answers for linked pull requests. On Windows a project inside WSL is listed by running Git in its distro, which starts it if it is stopped; it starts no distro but those holding the projects it reads. It stays `read`: the pull-request cache gets what GitHub answered, never a value the caller sends, and starting a distro is part of reading a project inside it.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:14",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-scan-method.ts:14-29",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts:57-162,240-285",
      "src/main/ipc/worktrees/listing/detected-worktree-scan-cache.ts:163-200",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-worktree-listing.ts:46-104",
      "src/main/git/command-runner/host-routing/local-git-runtime-route.ts:88-115",
      "src/main/github/pull-requests/refresh/host-pr-cache-backfill.ts:251-282",
    ),
  }),
  entry("rpc:workspaceCleanup.scanStream", "write", {
    reason:
      "Subscribing starts the same scan as workspaceCleanup.scan and streams its progress; closing the stream stops it, and a new stream under the same connection, request and `scanId` stops the earlier one. A scan that names no workspaces saves its result as the scan workspaceCleanup.getCachedScan returns: with `includeAllWorkspaces` it replaces the saved scan, otherwise it updates the rows it scanned. `skipGitWorktreeIds` leaves the named rows without Git evidence, so the caller shapes what clients show on load.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:31",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-scan-method.ts:31-90",
      "src/main/workspaces/cleanup/workspace-cleanup-scan-snapshot.ts:204-246",
      "src/main/runtime/client/runtime-subscription-registry.ts:36-54",
    ),
  }),
];
