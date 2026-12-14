import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const MARKDOWN_METHODS = "session-tabs/session-tab-markdown-methods.ts";

/** Where a markdown tab's file is read or saved: on this host, or on the paired server its workspace lives on. */
const DISK_HOST = "src/main/runtime/files/paths/markdown-tab-disk-host.ts:60-125";

/** Says whose tab list a call reads and where the file is. */
const TAB_FILE =
  "the file a markdown tab in the workspace's tab list shows (another person's list with `person`, which a workspace teammate may not name); for a workspace on a paired server, Orca reaches the file there with this host's pairing, and it refuses a file on a direct SSH host";

/** Classification of markdown tabs (`markdown`): the markdown file a tab shows, read and saved for a phone. */
export const RPC_MARKDOWN_TAB_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:markdown.readTab", "read", {
    reason: `Returns the text of ${TAB_FILE}. It accepts the tab-activation parameters (\`leafId\`, \`notifyClients\`, \`navigation\`, \`intent\`) but uses none: only \`worktree\` and \`person\` choose the tab list, and \`tabId\` the tab.`,
    source: rpcSource(
      `${MARKDOWN_METHODS}:9-18`,
      "src/main/runtime/rpc/methods/session-tabs/session-tab-target.ts:32-73",
      "src/main/runtime/files/paths/runtime-markdown-tab-operations.ts:23-38",
      DISK_HOST,
    ),
  }),
  entry("rpc:markdown.saveTab", "exec", {
    reason: `Writes the caller's \`content\` to ${TAB_FILE}, unless the file changed since \`baseVersion\`; as with files.writeIfUnchanged, a write to a workspace file is exec.`,
    source: rpcSource(
      `${MARKDOWN_METHODS}:19-33`,
      "src/main/runtime/files/paths/runtime-markdown-tab-operations.ts:40-58",
      "src/main/runtime/files/paths/markdown-tab-disk-documents.ts:141-164",
      DISK_HOST,
    ),
  }),
];
