/**
 * Reason text shared by classification rows in different family files, so rows that make the same
 * claim make it in the same words. Each phrase has the Orca source it was checked against, at the
 * pinned commit.
 */

/**
 * Why a desktop-control read is `exec`: the computer commands that only list and their methods
 * give this reason alike.
 */
export const DESKTOP_CONTROL_READ =
  "that only reads, but Orca serves it only to a caller holding its desktop-control permission, which a paired client holds only when it is granted at pairing. This server follows that choice: the owner's apps and window titles are for a caller trusted with the desktop, so it is exec, never a read for an observe client";

/** Where Orca declares the desktop-control permission and grants it at pairing. */
export const DESKTOP_CONTROL_SOURCE =
  "src/main/runtime/rpc/callers/rpc-method-permission.ts:1-3,8-9,22-25; src/main/runtime/rpc/server/pairing/pairing-offer-requests.ts:233";

/**
 * The runtime methods Orca's CLI calls to turn a workspace selector (`--worktree`, or the caller's
 * own directory) into one workspace.
 */
export const WORKSPACE_SELECTOR_READS =
  "a workspace selector is resolved with worktree.list, worktree.show, folderWorkspace.list, projectGroup.list and repo.list, and for a caller in an Orca chat with orchestration.partyLocation";

/** Where Orca's CLI resolves a workspace selector. */
export const WORKSPACE_SELECTOR_SOURCE =
  "src/cli/workspace-selection/workspace-selector.ts:98-158,196-207; src/cli/workspace-selection/enclosing-workspace-catalog.ts:30-46; src/cli/workspace-selection/wsl-caller-path-selector.ts:49; src/cli/workspace-selection/folder-workspace-selector.ts:23";

/** The runtime methods Orca's CLI calls to turn `--terminal`, or a workspace, into one terminal. */
export const TERMINAL_SELECTOR_READS =
  "the terminal is resolved with session.tabs.listAll for a copied tab reference, or with terminal.resolveActive for a workspace's active terminal";

/** Where Orca's CLI resolves a terminal. */
export const TERMINAL_SELECTOR_SOURCE =
  "src/cli/terminals/terminal-selector.ts:7-23; src/cli/tab-reference/copied-tab-reference.ts:115-131";
