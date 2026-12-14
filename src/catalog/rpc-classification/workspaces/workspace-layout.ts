import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const LAYOUT_METHODS = "workspace-layout/workspace-layout.ts";

/** Where the main-owned layout methods are registered only when the layout-owner switch is on. */
const MAIN_OWNED_ONLY = [
  "src/main/runtime/rpc/methods/eager-rpc-method-registry.ts:20",
  "src/shared/workspace-layout/layout-owner-switch.ts:9-15",
];

/** Says that a method is missing from shipped builds. */
const DARK_BUILD =
  "Registered only in builds with Orca's main-owned layout switch on; shipped builds at the pin have it off.";

/** Classification of workspace layouts (`layout`): the tabs, panes and groups each workspace shows, and the commands that change them. */
export const RPC_WORKSPACE_LAYOUT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:layout.apply", "destructive", {
    reason: `${DARK_BUILD} Applies one layout command to a workspace: it creates terminal tabs that start a shell, with the caller's \`creation.shellOverride\`, \`startupCwd\` and \`launchAgent\` or a workspace's default tabs, closes panes and tabs, restarts a pane (stopping its terminal first), puts panes' agents to sleep and wakes them, opens browser, editor, chat and room tabs, moves tabs between workspaces and renames tabs. A restart ends a running terminal and what ran in it. A sleep command's records set the command, arguments and environment a woken pane's agent resumes with, and their \`terminalHandle\` can name any terminal, whose messages then go to that pane and wake it.`,
    source: rpcSource(
      `${LAYOUT_METHODS}:135-150`,
      "src/shared/rpc-contract/workspace-layout/workspace-layout-params.ts:67-252",
      "src/shared/rpc-contract/workspace-layout/workspace-layout-terminal-tab-params.ts:21-67",
      "src/shared/rpc-contract/workspace-layout/workspace-layout-sleep-wake-params.ts:14-58",
      "src/main/runtime/terminal/recovery/layout-command-pane-starts.ts:13-35",
      "src/main/runtime/orca-runtime.ts:311-334",
      ...MAIN_OWNED_ONLY,
    ),
  }),
  entry("rpc:layout.getRemoteSnapshots", "read", {
    reason:
      "Returns the display-only copies this host keeps of its paired servers' last workspace layouts (tabs and panes), for paired servers it still has saved; it calls none of them.",
    source: rpcSource(
      `${LAYOUT_METHODS}:100-113`,
      "src/shared/remote-runtime/session-graph/remote-layout-snapshot.ts:1-13",
    ),
  }),
  entry("rpc:layout.reopenHeldPanes", "destructive", {
    reason: `${DARK_BUILD} Starts the terminal panes the caller names that the host holds while a newer Orca build's terminal service runs. To release the hold it first stops that newer service, which ends every terminal the service runs, then starts each pane, running its recorded startup command or resuming its recorded agent.`,
    source: rpcSource(
      `${LAYOUT_METHODS}:151-158`,
      "src/main/runtime/session-lifecycle/projection/restored-pane-materialize.ts:193-203",
      "src/main/runtime/terminal/recovery/held-pane-reopen.ts:36-58",
      "src/main/daemon/providers/routing/daemon-newer-protocol-hold.ts:116-141",
      ...MAIN_OWNED_ONLY,
    ),
  }),
  entry("rpc:layout.reportView", "write", {
    reason: `${DARK_BUILD} Records which group, tabs and panes the caller's window shows in each workspace, until its connection closes; the host then opens files that the command line and phones open into the group that window shows. A call with no connection id is refused.`,
    source: rpcSource(`${LAYOUT_METHODS}:163-190`, ...MAIN_OWNED_ONLY),
  }),
  entry("rpc:layout.startWslHeldPanes", "exec", {
    reason: `${DARK_BUILD} Starts the terminal panes the caller names that the host held because their WSL distro was stopped, as the user's own act, which starts the distro; each pane runs its recorded startup command or resumes its recorded agent.`,
    source: rpcSource(
      `${LAYOUT_METHODS}:159-166`,
      "src/main/runtime/session-lifecycle/projection/restored-pane-materialize.ts:205-245",
      ...MAIN_OWNED_ONLY,
    ),
  }),
  entry("rpc:layout.subscribe", "read", {
    reason:
      "Subscribing streams each workspace's layout (tabs, panes, groups), a snapshot then every change, limited to `workspaces` when given and, for a workspace teammate, to its agent's workspaces. Subscribing has no effect beyond the subscription itself.",
    source: rpcSource(
      `${LAYOUT_METHODS}:33-88`,
      "src/main/bots/team-share/teammate-layout-stream.ts",
    ),
  }),
  entry("rpc:layout.unsubscribe", "write", {
    reason:
      "Ends a layout subscription by id. Orca keys it by the caller's connection; a call with no connection id, as on the local socket, uses the shared key `local`, and ids end in a running number, so a local caller can end another local caller's stream.",
    source: rpcSource(`${LAYOUT_METHODS}:26-30,89-98`),
  }),
];
