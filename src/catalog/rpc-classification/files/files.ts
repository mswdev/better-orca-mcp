import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of file access in a worktree and on the host (`files`). Worktree paths are relative; the runtime refuses absolute paths and `..`, resolves symlinks, and refuses a real path outside Orca's allowed roots. */
export const RPC_FILES_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:files.browseServerDir", "write", {
    reason: "Lists a caller-named folder on the host; names only.",
    source: rpcSource("files/files.ts:217"),
  }),
  entry("rpc:files.commitUpload", "exec", {
    reason: "Moves an uploaded file from its staging name into place in a worktree.",
    source: rpcSource("files/files-mutation-methods.ts:147"),
  }),
  entry("rpc:files.copy", "exec", {
    reason: "Copies a file or folder within a worktree.",
    source: rpcSource("files/files-mutation-methods.ts:187"),
  }),
  entry("rpc:files.createDir", "exec", {
    reason: "Creates a folder in a worktree.",
    source: rpcSource("files/files-mutation-methods.ts:123"),
  }),
  entry("rpc:files.createDirNoClobber", "exec", {
    reason: "Creates a folder in a worktree unless the name is taken.",
    source: rpcSource("files/files-mutation-methods.ts:135"),
  }),
  entry("rpc:files.createFile", "exec", {
    reason: "Creates an empty file in a worktree.",
    source: rpcSource("files/files-mutation-methods.ts:111"),
  }),
  entry("rpc:files.delete", "destructive", {
    reason: "Deletes a file or folder in a worktree, recursively if asked.",
    source: rpcSource("files/files-mutation-methods.ts:200"),
  }),
  entry("rpc:files.formatText", "exec", {
    reason: "Runs the repository's configured formatter command on text for a worktree file.",
    source: rpcSource("files/files-mutation-methods.ts:42"),
  }),
  entry("rpc:files.list", "read", {
    reason: "Lists a worktree's files.",
    source: rpcSource("files/files.ts:41"),
  }),
  entry("rpc:files.listAll", "read", {
    reason: "Lists a worktree's file paths, optionally through symlinks; names only.",
    source: rpcSource("files/files.ts:227"),
  }),
  entry("rpc:files.listMarkdownDocuments", "read", {
    reason: "Lists a worktree's Markdown documents.",
    source: rpcSource("files/files.ts:244"),
  }),
  entry("rpc:files.open", "write", {
    reason: "Opens a worktree file in the host's editor.",
    source: rpcSource("files/files.ts:76"),
  }),
  entry("rpc:files.openDiff", "write", {
    reason: "Opens a worktree file's diff in the host's editor.",
    source: rpcSource("files/files.ts:88"),
  }),
  entry("rpc:files.pathsExist", "read", {
    reason: "Reports which worktree paths exist.",
    source: rpcSource("files/files.ts:250"),
  }),
  entry("rpc:files.read", "read", {
    reason:
      "Reads a worktree file's contents as text; the runtime resolves symlinks and refuses a real path outside Orca's allowed roots (its repositories, worktrees, project folders and workspace folder), so a link can reach another of those but not the rest of the host.",
    source: rpcSource(
      "files/files.ts:101",
      "src/main/runtime/files/file-reads.ts:291",
      "src/main/ipc/filesystem/access/filesystem-auth.ts:104",
    ),
  }),
  entry("rpc:files.readChatImage", "write", {
    reason:
      "Reads an image by a caller-named path, inside the project or anywhere the chat image rule allows; images only.",
    source: rpcSource("files/files.ts:168"),
  }),
  entry("rpc:files.readChunk", "read", {
    reason:
      "Reads raw bytes of a worktree file in chunks; the runtime resolves symlinks and refuses a real path outside Orca's allowed roots (its repositories, worktrees, project folders and workspace folder), so a link can reach another of those but not the rest of the host.",
    source: rpcSource(
      "files/files.ts:179",
      "src/main/runtime/files/file-reads.ts:205",
      "src/main/ipc/filesystem/access/filesystem-auth.ts:104",
    ),
  }),
  entry("rpc:files.readDir", "read", {
    reason: "Lists a worktree folder, optionally through symlinks; names and types only.",
    source: rpcSource("files/files.ts:192"),
  }),
  entry("rpc:files.readDocPreview", "read", {
    reason:
      "Reads a worktree document for preview; its real path must stay inside the worktree, and the file is opened without following links.",
    source: rpcSource(
      "files/files.ts:109",
      "src/shared/document-preview/doc-preview-file-access.ts:109",
      "src/shared/document-preview/doc-preview-file-access.ts:115",
    ),
  }),
  entry("rpc:files.readDocPreviewChunk", "read", {
    reason:
      "Reads a worktree document or its media in chunks for preview; its real path must stay inside the worktree, and the file is opened without following links.",
    source: rpcSource(
      "files/files.ts:123",
      "src/shared/document-preview/doc-preview-file-access.ts:109",
      "src/shared/document-preview/doc-preview-file-access.ts:115",
    ),
  }),
  entry("rpc:files.readPreview", "read", {
    reason:
      "Reads a worktree file's preview; the runtime resolves symlinks and refuses a real path outside Orca's allowed roots (its repositories, worktrees, project folders and workspace folder), so a link can reach another of those but not the rest of the host.",
    source: rpcSource(
      "files/files.ts:155",
      "src/main/runtime/files/file-reads.ts:94",
      "src/main/ipc/filesystem/access/filesystem-auth.ts:104",
    ),
  }),
  entry("rpc:files.readTerminalArtifact", "exec", {
    reason:
      "Reads a host file outside the worktree under a grant files.resolveTerminalPath issues for any path; raw content comes back.",
    source: rpcSource("files/files-terminal-artifact-methods.ts:11"),
  }),
  entry("rpc:files.readTerminalArtifactChunk", "exec", {
    reason: "Reads a granted host file outside the worktree in chunks; raw bytes come back.",
    source: rpcSource("files/files-terminal-artifact-methods.ts:55"),
  }),
  entry("rpc:files.readTerminalArtifactPreview", "exec", {
    reason: "Reads a granted host file outside the worktree for preview.",
    source: rpcSource("files/files-terminal-artifact-methods.ts:24"),
  }),
  entry("rpc:files.rename", "exec", {
    reason: "Renames or moves a file or folder within a worktree.",
    source: rpcSource("files/files-mutation-methods.ts:174"),
  }),
  entry("rpc:files.replaceWithUpload", "exec", {
    reason: "Replaces a worktree file with an uploaded one.",
    source: rpcSource("files/files-mutation-methods.ts:160"),
  }),
  entry("rpc:files.resolveTerminalPath", "write", {
    reason:
      "Resolves a path a terminal printed and grants the caller access to it; Orca puts no host path off limits.",
    source: rpcSource(
      "files/files.ts:139",
      "src/main/runtime/terminal/terminal-path-resolver.ts:163",
    ),
  }),
  entry("rpc:files.saveAbort", "write", {
    reason: "Abandons a staged save or upload.",
    source: rpcSource("src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts:115"),
  }),
  entry("rpc:files.saveBegin", "write", {
    reason: "Starts a staged save of a worktree file in the host's staging folder.",
    source: rpcSource("src/main/runtime/rpc/methods/files/files-staged-save-methods.ts:19"),
  }),
  entry("rpc:files.saveChunk", "write", {
    reason: "Adds a chunk to a staged save or upload in the host's staging folder.",
    source: rpcSource("src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts:113"),
  }),
  entry("rpc:files.saveCommit", "exec", {
    reason: "Writes a staged save over a worktree file unless the file changed on disk.",
    source: rpcSource("src/main/runtime/rpc/methods/files/files-staged-save-methods.ts:42"),
  }),
  entry("rpc:files.search", "read", {
    reason: "Searches a worktree's file contents with ripgrep, which does not follow symlinks.",
    source: rpcSource(
      "files/files-search-methods.ts:9",
      "src/shared/file-search/text-search.ts:48",
    ),
  }),
  entry("rpc:files.searchPaths", "read", {
    reason: "Searches a worktree's file paths; names only.",
    source: rpcSource("files/files.ts:50"),
  }),
  entry("rpc:files.stat", "read", {
    reason: "Reports a worktree path's metadata, optionally through a symlink.",
    source: rpcSource("files/files.ts:257"),
  }),
  entry("rpc:files.statTerminalArtifact", "write", {
    reason: "Reports the metadata of a granted host file outside the worktree.",
    source: rpcSource("files/files-terminal-artifact-methods.ts:47"),
  }),
  entry("rpc:files.unwatch", "write", {
    reason:
      "Ends any registration in the runtime's subscription registry by id, with no owner check; ids are counters, so a caller can end another client's file watch, terminal stream, worker dock or port forward. Nothing ended is lost for good.",
    source: rpcSource(
      "files/files.ts:265-273",
      "src/main/runtime/client/runtime-subscription-registry.ts:90-107,140",
    ),
  }),
  entry("rpc:files.uploadBegin", "write", {
    reason: "Starts a staged upload of a new worktree file in the host's staging folder.",
    source: rpcSource("src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts:112"),
  }),
  entry("rpc:files.uploadCommit", "exec", {
    reason: "Creates a worktree file from a staged upload, refusing a taken name.",
    source: rpcSource("src/main/runtime/rpc/server/runtime-rpc-mobile-method-routing.ts:114"),
  }),
  entry("rpc:files.watch", "read", {
    reason:
      "Streams a worktree's file changes; subscribing starts a watcher and changes nothing on disk.",
    source: rpcSource("files/files-watch-method.ts:11"),
  }),
  entry("rpc:files.write", "exec", {
    reason: "Writes text to a worktree file.",
    source: rpcSource("files/files-mutation-methods.ts:55"),
  }),
  entry("rpc:files.writeBase64", "exec", {
    reason: "Writes bytes to a worktree file.",
    source: rpcSource("files/files-mutation-methods.ts:84"),
  }),
  entry("rpc:files.writeBase64Chunk", "exec", {
    reason: "Writes or appends a chunk of bytes to a worktree file.",
    source: rpcSource("files/files-mutation-methods.ts:97"),
  }),
  entry("rpc:files.writeIfUnchanged", "exec", {
    reason: "Writes text to a worktree file unless it changed on disk.",
    source: rpcSource("files/files-mutation-methods.ts:68"),
  }),
  entry("rpc:files.writeTerminalArtifact", "exec", {
    reason:
      "Writes a granted host file outside the worktree; files.resolveTerminalPath grants any path.",
    source: rpcSource("files/files-terminal-artifact-methods.ts:70"),
  }),
];
