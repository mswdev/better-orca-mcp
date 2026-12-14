import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of workspace cleanup (`workspaceCleanup`): the scan that finds workspaces to clean up, the preview, the run that removes them, and the reports and disk-usage reads around it. */
export const RPC_WORKSPACE_CLEANUP_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:workspaceCleanup.codexHistoryDiskUsage", "read", {
    reason:
      "Reports how much disk Codex's history takes on the host, from a walk of Codex's own history folders (the default home, Orca's Codex account homes and the configured source home) in a worker thread; a walk within the last five minutes is reused. `consumerId` only names the caller's wait, keyed by its connection, so the host can stop a walk no one still waits for.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:84",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:20-55",
      "src/main/codex/history/disk-usage/codex-history-disk-usage.ts",
      "src/main/codex/history/cleanup/codex-host-rollout-homes.ts:89-105",
    ),
  }),
  entry("rpc:workspaceCleanup.getCachedScan", "read", {
    reason:
      "Returns the host's last saved broad cleanup scan, a file in Orca's profile folder that only its own fleet scans write.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:92",
      "src/main/workspaces/cleanup/workspace-cleanup-scan-snapshot.ts:87-97",
    ),
  }),
  entry("rpc:workspaceCleanup.orcaChatHistoryDiskUsage", "read", {
    reason: "Reports the size of Orca's own chat-history database files in its profile folder.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:91",
      "src/main/workspaces/cleanup/chat-history/orca-chat-history-disk-usage.ts:34-43",
    ),
  }),
  entry("rpc:workspaceCleanup.preview", "write", {
    reason:
      "Shows what a cleanup run would remove now, removing nothing; `rules` and `repoOverride` are evaluated in place of the saved rules and are not saved. To decide, it runs the cleanup scan's Git reads on every project, and on Windows listing a WSL project's worktrees runs Git in that distro, which starts it if it is stopped.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:61",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:129-153",
      "src/main/workspaces/cleanup/workspace-cleanup-enabled-rules.ts:73-112,246-265",
      "src/main/workspaces/cleanup/workspace-cleanup-run-evidence.ts:93",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-worktree-listing.ts:46-104",
    ),
  }),
  entry("rpc:workspaceCleanup.releaseCodexHistoryDiskUsage", "write", {
    reason:
      "Says a caller stopped waiting for the Codex history size; once no wait is left the host stops the walk. Waits are keyed by connection, so a caller can end a wait another client on the same connection made under the same `consumerId`.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:98",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:14-16,98-106",
    ),
  }),
  entry("rpc:workspaceCleanup.report", "read", {
    reason:
      "Returns the host's cleanup run history, whether a run is going and when the next is due, from Orca's run-history folder. When a run is going it notes that a client saw it, so Orca announces that run's end to clients; nothing else changes.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:77",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:155-171,312-322",
    ),
  }),
  entry("rpc:workspaceCleanup.reportUnsavedEditors", "write", {
    reason:
      "Records which workspaces the caller's window holds unsaved editor buffers in, replacing its last report until its connection closes. A cleanup run keeps every workspace any client reported, so a caller can keep any workspace from removal, or clear the report that protected one.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:108",
      "src/main/workspaces/cleanup/workspace-cleanup-client-unsaved-editors.ts:1-45",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-runner-methods.ts:108-118",
    ),
  }),
  entry("rpc:workspaceCleanup.runNow", "destructive", {
    reason:
      "Starts a cleanup run now, or joins one already going. It removes or archives every workspace the saved cleanup rules mark, and when its sweep is due deletes the Orca chats and agent transcripts of removed workspaces that settings say to delete. `trigger` only labels the run.",
    source: rpcSource(
      "workspaces/workspace-cleanup-runner-methods.ts:69",
      "src/main/workspaces/cleanup/workspace-cleanup-runner.ts:119-127,268-329",
      "src/main/workspaces/cleanup/workspace-cleanup-removal-step.ts:171",
      "src/main/workspaces/cleanup/chat-history/chat-history-sweep-schedule.ts:94-125",
    ),
  }),
  entry("rpc:workspaceCleanup.scan", "write", {
    reason:
      "Scans workspaces for cleanup candidates. It runs Git reads on every project, or the ones `worktreeIds` names, and on Windows listing a WSL project's worktrees runs Git in that distro, which starts it if it is stopped. On a headless host it first refreshes the saved pull-request cache from GitHub for the linked pull requests. `skipGitWorktreeIds`, `includeAllWorkspaces` and `refreshActivity` only narrow, widen or refresh what is read.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:14",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-scan-method.ts:14-29",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts:57-162",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-worktree-listing.ts:46-104",
      "src/main/github/pull-requests/refresh/host-pr-cache-backfill.ts:251-282",
    ),
  }),
  entry("rpc:workspaceCleanup.scanStream", "write", {
    reason:
      "Subscribing starts the same scan as workspaceCleanup.scan and streams its progress; closing the stream stops it, and a new stream under the same connection, request and `scanId` stops the earlier one. A scan of every workspace also replaces the saved scan that workspaceCleanup.getCachedScan returns to every client.",
    source: rpcSource(
      "workspaces/workspace-cleanup-scan-method.ts:31",
      "src/main/runtime/rpc/methods/workspaces/workspace-cleanup-scan-method.ts:31-90",
      "src/main/ipc/workspace-cleanup/workspace-cleanup-scan.ts:57-162",
      "src/main/workspaces/cleanup/workspace-cleanup-scan-snapshot.ts:204",
      "src/main/runtime/client/runtime-subscription-registry.ts:36-54",
    ),
  }),
];
