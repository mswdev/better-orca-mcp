import { AGENT_ROWS } from "./classification/agents/agent.js";
import { MCP_ROWS } from "./classification/agents/mcp.js";
import { ORCHESTRATION_ROWS } from "./classification/agents/orchestration.js";
import { TERMINAL_ROWS } from "./classification/agents/terminal.js";
import { AUTOMATIONS_ROWS } from "./classification/bots/automations.js";
import { BOT_ROWS } from "./classification/bots/bot.js";
import { SLACK_ROWS } from "./classification/bots/slack.js";
import { INTERACTION_ROWS } from "./classification/browser/interaction.js";
import { NAVIGATION_ROWS } from "./classification/browser/navigation.js";
import { PAGE_STATE_ROWS } from "./classification/browser/page-state.js";
import { READING_ROWS } from "./classification/browser/reading.js";
import { TABS_ROWS } from "./classification/browser/tabs.js";
import { COMPUTER_ROWS } from "./classification/devices/computer.js";
import { EMULATOR_ROWS } from "./classification/devices/emulator.js";
import { CALENDAR_ROWS } from "./classification/google/calendar.js";
import { DOCS_ROWS } from "./classification/google/docs.js";
import { DRIVE_ROWS } from "./classification/google/drive.js";
import { GMAIL_ROWS } from "./classification/google/gmail.js";
import { GOOGLE_ACCOUNT_ROWS } from "./classification/google/google-account.js";
import { ACCOUNTS_ROWS } from "./classification/host/accounts.js";
import { ENVIRONMENTS_ROWS } from "./classification/host/environments.js";
import { MACHINE_ROWS } from "./classification/host/machine.js";
import { PLUGINS_ROWS } from "./classification/host/plugins.js";
import { JIRA_ROWS } from "./classification/trackers/jira.js";
import { LINEAR_ROWS } from "./classification/trackers/linear.js";
import { REPO_ROWS } from "./classification/workspaces/repo.js";
import { WORKSPACE_ROWS } from "./classification/workspaces/workspace.js";
import { WORKTREE_ROWS } from "./classification/workspaces/worktree.js";
import type { ClassificationEntry } from "./classification-row.js";
import { RPC_ACCOUNT_ROWS } from "./rpc-classification/accounts/accounts.js";
import { RPC_ANTIGRAVITY_ACCOUNT_ROWS } from "./rpc-classification/accounts/antigravity-accounts.js";
import { RPC_ARTIFACT_ROWS } from "./rpc-classification/accounts/artifacts.js";
import { RPC_ORCA_ACCOUNT_ROWS } from "./rpc-classification/accounts/orca-account.js";
import { RPC_USAGE_CREDENTIAL_ROWS } from "./rpc-classification/accounts/usage-credentials.js";
import { RPC_AGENT_ROWS } from "./rpc-classification/agents/agent.js";
import { RPC_AGENT_SESSION_ROWS } from "./rpc-classification/agents/agent-session.js";
import { RPC_AI_VAULT_ROWS } from "./rpc-classification/agents/ai-vault.js";
import { RPC_MANAGED_RUNTIME_ROWS } from "./rpc-classification/agents/managed-runtime.js";
import { RPC_ORCHESTRATION_ROWS } from "./rpc-classification/agents/orchestration.js";
import { RPC_PAIRED_SERVER_ASK_ROWS } from "./rpc-classification/agents/paired-server-asks.js";
import { RPC_SESSION_TABS_ROWS } from "./rpc-classification/agents/session-tabs.js";
import { RPC_AUTOMATION_ROWS } from "./rpc-classification/bots/automations.js";
import { RPC_BOT_ACCOUNT_ROWS } from "./rpc-classification/bots/bot-accounts.js";
import { RPC_BOT_ITEM_ROWS } from "./rpc-classification/bots/bot-items.js";
import { RPC_BOT_SHARE_PHONE_ROWS } from "./rpc-classification/bots/bot-share-phone.js";
import { RPC_BOT_SHARING_ROWS } from "./rpc-classification/bots/bot-sharing.js";
import { RPC_BOT_TOOL_ROWS } from "./rpc-classification/bots/bot-tools.js";
import { RPC_BOTS_ROWS } from "./rpc-classification/bots/bots.js";
import { RPC_CONNECTOR_ROWS } from "./rpc-classification/bots/connector.js";
import { RPC_WEBHOOKS_ROWS } from "./rpc-classification/bots/webhooks.js";
import { RPC_DESKTOP_BROWSER_BRIDGE_ROWS } from "./rpc-classification/browser/desktop-browser-bridge.js";
import { RPC_BROWSER_HOSTING_ROWS } from "./rpc-classification/browser/hosting.js";
import { RPC_LINK_PREVIEW_ROWS } from "./rpc-classification/browser/link-preview.js";
import { RPC_BROWSER_PAGE_ROWS } from "./rpc-classification/browser/pages.js";
import { RPC_COMPUTER_ROWS } from "./rpc-classification/devices/computer.js";
import { RPC_DESKTOP_WINDOW_ROWS } from "./rpc-classification/devices/desktop-window.js";
import { RPC_EMULATOR_ROWS } from "./rpc-classification/devices/emulator.js";
import { RPC_CLIPBOARD_ROWS } from "./rpc-classification/files/clipboard.js";
import { RPC_FILES_ROWS } from "./rpc-classification/files/files.js";
import { RPC_MARKDOWN_TAB_ROWS } from "./rpc-classification/files/markdown-tabs.js";
import { RPC_GOOGLE_ROWS } from "./rpc-classification/google/google.js";
import { RPC_HOST_ROWS } from "./rpc-classification/host/host-capabilities.js";
import { RPC_MANAGED_SERVER_ROWS } from "./rpc-classification/host/managed-server.js";
import { RPC_ORCAD_ROWS } from "./rpc-classification/host/orcad.js";
import { RPC_PAIRING_ROWS } from "./rpc-classification/host/pairing.js";
import { RPC_SETTINGS_ROWS } from "./rpc-classification/host/settings.js";
import { RPC_SPEECH_ROWS } from "./rpc-classification/host/speech.js";
import { RPC_SSH_ROWS } from "./rpc-classification/host/ssh.js";
import { RPC_STATUS_ROWS } from "./rpc-classification/host/status.js";
import { RPC_UI_ROWS } from "./rpc-classification/host/ui.js";
import { RPC_UPDATER_ROWS } from "./rpc-classification/host/updater.js";
import { RPC_MCP_SERVER_ROWS } from "./rpc-classification/mcp-servers/mcp-servers.js";
import { RPC_MOBILE_RELAY_ROWS } from "./rpc-classification/mobile/mobile-relay.js";
import { RPC_MOBILE_WEB_ROWS } from "./rpc-classification/mobile/mobile-web.js";
import { RPC_NOTIFICATION_ROWS } from "./rpc-classification/mobile/notifications.js";
import { RPC_PLUGIN_ROWS } from "./rpc-classification/plugins/plugins.js";
import { RPC_PROJECT_ROWS } from "./rpc-classification/projects/project.js";
import { RPC_REPO_ROWS } from "./rpc-classification/projects/repo.js";
import { RPC_SKILL_ROWS } from "./rpc-classification/skills/skills.js";
import { RPC_BITBUCKET_ROWS } from "./rpc-classification/source-control/bitbucket.js";
import { RPC_GIT_ROWS } from "./rpc-classification/source-control/git.js";
import { RPC_GITHUB_ROWS } from "./rpc-classification/source-control/github.js";
import { RPC_GITLAB_ROWS } from "./rpc-classification/source-control/gitlab.js";
import { RPC_HOSTED_REVIEW_ROWS } from "./rpc-classification/source-control/hosted-review.js";
import { RPC_TERMINAL_ROWS } from "./rpc-classification/terminals/terminal.js";
import { RPC_JIRA_ROWS } from "./rpc-classification/trackers/jira.js";
import { RPC_LINEAR_ROWS } from "./rpc-classification/trackers/linear.js";
import { RPC_SIDEBAR_INPUT_ROWS } from "./rpc-classification/workspaces/sidebar-inputs.js";
import { RPC_WORKSPACE_CLEANUP_ROWS } from "./rpc-classification/workspaces/workspace-cleanup.js";
import { RPC_WORKSPACE_LAYOUT_ROWS } from "./rpc-classification/workspaces/workspace-layout.js";
import { RPC_WORKSPACE_PORT_ROWS } from "./rpc-classification/workspaces/workspace-ports.js";
import { RPC_WORKSPACE_REFERENCE_ROWS } from "./rpc-classification/workspaces/workspace-references.js";
import { RPC_WORKTREE_ROWS } from "./rpc-classification/workspaces/worktree.js";

/**
 * The checked-in classification overlay: one class per operation, written and reviewed by hand.
 * It is authoritative. Nothing classifies an operation by its name at run time, and an operation
 * missing from this table is unclassified, so it needs the `full` tier (default deny).
 *
 * This file is the composition root of the table and holds no rows of its own. The rows live in
 * one file per command family under `classification/`, and one file per runtime-method family
 * under `rpc-classification/`, so that each family can be reviewed on its own. It is the only file
 * in `src/catalog/` that imports from either directory: a deliberate, tested exception to "parents
 * do not import from child feature directories", kept so that every other module sees one table
 * through this file and the family files never import each other.
 *
 * Rules applied, strictest reading first:
 * - `exec`: anything that amounts to running commands: terminal input, creating a terminal with a
 *   command, launching an agent, running setup scripts, hooks, plugins, automations or webhooks,
 *   and driving a browser, an emulator or the desktop.
 * - `message`: messaging an existing agent. A command that consumes or rebinds another agent's
 *   mail, or answers for it, is not `read` and not `message`; it is `write`. Every `message` row
 *   carries an argument rule: the flags that can do no more than deliver the caller's text to an
 *   existing agent, each with its reason and, where only some values of a flag are plain, the
 *   kind of value it must have (`--to` a terminal handle), and the stricter class of every other
 *   call (one that interrupts, names a lifecycle type, a payload, a file, a sender or another
 *   machine, uses a flag Orca adds later, or whose arguments are not known). `classifyCall`
 *   applies it. A runtime method's `message` row names parameter paths instead of flags: the
 *   paths that do no more than deliver the caller's answer, each with its reason, and the stricter
 *   class of a call that passes any other path or whose parameters are not known
 *   (`classifyRpcCall` applies it).
 * - `destructive`: no way back: what it removes, ends or sends cannot be restored or recalled. That
 *   includes any command that removes a stored sign-in, credential, token or saved data, whatever
 *   else it does: only a person can sign in again, and lost data cannot be brought back.
 * - `admin`: accounts, credentials, pairings, settings, skills and host administration.
 * - Code the caller writes (JavaScript in a page, text typed into a terminal, a shell command) is
 *   `exec`, which already means "can do anything that surface can", deleting included. A
 *   structured command or parameter with a named removal among its values takes the class of the
 *   strictest thing it can dispatch, so it is `destructive` when one value removes or expires a
 *   stored sign-in or saved data.
 * - `self`: a command that acts on the machine running this server whatever target is named:
 *   every command Orca's `ignoresRemoteSelection` lists, the entry points Orca runs before its
 *   argument parser, commands whose handler refuses a remote runtime, and commands that read or
 *   write a file on this machine even on a call that passes no local-path flag or positional. A
 *   command that opens a path on this machine only through its local-path flags or the
 *   positionals that fill them (`LOCAL_PATH_FLAGS`) keeps the class of its effect: the gate refuses those flags over HTTP and on a paired target, and raises a call
 *   that uses one to at least `exec` on the `local` target. `self`
 *   outranks `destructive`: a destructive `self` command stays `self`, because `self` is refused
 *   wherever `destructive` is (and over HTTP in every tier as well).
 * - A read that starts a stopped WSL distro only because what it reads lives there stays `read`,
 *   as a read through a saved SSH target connects to it; a parameter whose purpose is to wake the
 *   distro (`wakeWslDistro`) makes the method `write`.
 * - A command that is retired, deprecated or a no-op at the pin keeps the class of the action its
 *   name, usage and flags describe. Over stdio the server runs whatever Orca CLI is installed,
 *   which can be older than the pin and still do that action.
 *
 * Every row carries a one-line reason and the Orca source it was checked against, at the pinned
 * release (`orca-pin.json`). Paths are relative to the Orca repository.
 */

/** One row of the classification table. */
export type { ClassificationEntry } from "./classification-row.js";

/** One command family's rows, named by its file under `classification/`. */
export interface ClassificationFamily {
  /** The family file's path under `classification/`, without extension. */
  readonly name: string;
  /** Its rows. */
  readonly rows: readonly ClassificationEntry[];
}

/** Every CLI command family, in the order of their names. */
export const CLASSIFICATION_FAMILIES: readonly ClassificationFamily[] = [
  { name: "agents/agent", rows: AGENT_ROWS },
  { name: "agents/mcp", rows: MCP_ROWS },
  { name: "agents/orchestration", rows: ORCHESTRATION_ROWS },
  { name: "agents/terminal", rows: TERMINAL_ROWS },
  { name: "bots/automations", rows: AUTOMATIONS_ROWS },
  { name: "bots/bot", rows: BOT_ROWS },
  { name: "bots/slack", rows: SLACK_ROWS },
  { name: "browser/interaction", rows: INTERACTION_ROWS },
  { name: "browser/navigation", rows: NAVIGATION_ROWS },
  { name: "browser/page-state", rows: PAGE_STATE_ROWS },
  { name: "browser/reading", rows: READING_ROWS },
  { name: "browser/tabs", rows: TABS_ROWS },
  { name: "devices/computer", rows: COMPUTER_ROWS },
  { name: "devices/emulator", rows: EMULATOR_ROWS },
  { name: "google/calendar", rows: CALENDAR_ROWS },
  { name: "google/docs", rows: DOCS_ROWS },
  { name: "google/drive", rows: DRIVE_ROWS },
  { name: "google/gmail", rows: GMAIL_ROWS },
  { name: "google/google-account", rows: GOOGLE_ACCOUNT_ROWS },
  { name: "host/accounts", rows: ACCOUNTS_ROWS },
  { name: "host/environments", rows: ENVIRONMENTS_ROWS },
  { name: "host/machine", rows: MACHINE_ROWS },
  { name: "host/plugins", rows: PLUGINS_ROWS },
  { name: "trackers/jira", rows: JIRA_ROWS },
  { name: "trackers/linear", rows: LINEAR_ROWS },
  { name: "workspaces/repo", rows: REPO_ROWS },
  { name: "workspaces/workspace", rows: WORKSPACE_ROWS },
  { name: "workspaces/worktree", rows: WORKTREE_ROWS },
];

/**
 * Every runtime-method family, in the order of their names: `name` is the family file's path under
 * `rpc-classification/`. A runtime method with no row here is listed in
 * `_shared/rpc-pending.ts` until its family lands.
 */
export const RPC_CLASSIFICATION_FAMILIES: readonly ClassificationFamily[] = [
  { name: "accounts/accounts", rows: RPC_ACCOUNT_ROWS },
  { name: "accounts/antigravity-accounts", rows: RPC_ANTIGRAVITY_ACCOUNT_ROWS },
  { name: "accounts/artifacts", rows: RPC_ARTIFACT_ROWS },
  { name: "accounts/orca-account", rows: RPC_ORCA_ACCOUNT_ROWS },
  { name: "accounts/usage-credentials", rows: RPC_USAGE_CREDENTIAL_ROWS },
  { name: "agents/agent", rows: RPC_AGENT_ROWS },
  { name: "agents/agent-session", rows: RPC_AGENT_SESSION_ROWS },
  { name: "agents/ai-vault", rows: RPC_AI_VAULT_ROWS },
  { name: "agents/managed-runtime", rows: RPC_MANAGED_RUNTIME_ROWS },
  { name: "agents/orchestration", rows: RPC_ORCHESTRATION_ROWS },
  { name: "agents/paired-server-asks", rows: RPC_PAIRED_SERVER_ASK_ROWS },
  { name: "agents/session-tabs", rows: RPC_SESSION_TABS_ROWS },
  { name: "bots/automations", rows: RPC_AUTOMATION_ROWS },
  { name: "bots/bot-accounts", rows: RPC_BOT_ACCOUNT_ROWS },
  { name: "bots/bot-items", rows: RPC_BOT_ITEM_ROWS },
  { name: "bots/bot-share-phone", rows: RPC_BOT_SHARE_PHONE_ROWS },
  { name: "bots/bot-sharing", rows: RPC_BOT_SHARING_ROWS },
  { name: "bots/bot-tools", rows: RPC_BOT_TOOL_ROWS },
  { name: "bots/bots", rows: RPC_BOTS_ROWS },
  { name: "bots/connector", rows: RPC_CONNECTOR_ROWS },
  { name: "bots/webhooks", rows: RPC_WEBHOOKS_ROWS },
  { name: "browser/desktop-browser-bridge", rows: RPC_DESKTOP_BROWSER_BRIDGE_ROWS },
  { name: "browser/hosting", rows: RPC_BROWSER_HOSTING_ROWS },
  { name: "browser/link-preview", rows: RPC_LINK_PREVIEW_ROWS },
  { name: "browser/pages", rows: RPC_BROWSER_PAGE_ROWS },
  { name: "devices/computer", rows: RPC_COMPUTER_ROWS },
  { name: "devices/desktop-window", rows: RPC_DESKTOP_WINDOW_ROWS },
  { name: "devices/emulator", rows: RPC_EMULATOR_ROWS },
  { name: "files/clipboard", rows: RPC_CLIPBOARD_ROWS },
  { name: "files/files", rows: RPC_FILES_ROWS },
  { name: "files/markdown-tabs", rows: RPC_MARKDOWN_TAB_ROWS },
  { name: "google/google", rows: RPC_GOOGLE_ROWS },
  { name: "host/host-capabilities", rows: RPC_HOST_ROWS },
  { name: "host/managed-server", rows: RPC_MANAGED_SERVER_ROWS },
  { name: "host/orcad", rows: RPC_ORCAD_ROWS },
  { name: "host/pairing", rows: RPC_PAIRING_ROWS },
  { name: "host/settings", rows: RPC_SETTINGS_ROWS },
  { name: "host/speech", rows: RPC_SPEECH_ROWS },
  { name: "host/ssh", rows: RPC_SSH_ROWS },
  { name: "host/status", rows: RPC_STATUS_ROWS },
  { name: "host/ui", rows: RPC_UI_ROWS },
  { name: "host/updater", rows: RPC_UPDATER_ROWS },
  { name: "mcp-servers/mcp-servers", rows: RPC_MCP_SERVER_ROWS },
  { name: "mobile/mobile-relay", rows: RPC_MOBILE_RELAY_ROWS },
  { name: "mobile/mobile-web", rows: RPC_MOBILE_WEB_ROWS },
  { name: "mobile/notifications", rows: RPC_NOTIFICATION_ROWS },
  { name: "plugins/plugins", rows: RPC_PLUGIN_ROWS },
  { name: "projects/project", rows: RPC_PROJECT_ROWS },
  { name: "projects/repo", rows: RPC_REPO_ROWS },
  { name: "skills/skills", rows: RPC_SKILL_ROWS },
  { name: "source-control/bitbucket", rows: RPC_BITBUCKET_ROWS },
  { name: "source-control/git", rows: RPC_GIT_ROWS },
  { name: "source-control/github", rows: RPC_GITHUB_ROWS },
  { name: "source-control/gitlab", rows: RPC_GITLAB_ROWS },
  { name: "source-control/hosted-review", rows: RPC_HOSTED_REVIEW_ROWS },
  { name: "terminals/terminal", rows: RPC_TERMINAL_ROWS },
  { name: "trackers/jira", rows: RPC_JIRA_ROWS },
  { name: "trackers/linear", rows: RPC_LINEAR_ROWS },
  { name: "workspaces/sidebar-inputs", rows: RPC_SIDEBAR_INPUT_ROWS },
  { name: "workspaces/workspace-cleanup", rows: RPC_WORKSPACE_CLEANUP_ROWS },
  { name: "workspaces/workspace-layout", rows: RPC_WORKSPACE_LAYOUT_ROWS },
  { name: "workspaces/workspace-ports", rows: RPC_WORKSPACE_PORT_ROWS },
  { name: "workspaces/workspace-references", rows: RPC_WORKSPACE_REFERENCE_ROWS },
  { name: "workspaces/worktree", rows: RPC_WORKTREE_ROWS },
];

/** Orders two rows by operation, comparing UTF-16 code units so the order is the same everywhere. */
function compareOperations(left: ClassificationEntry, right: ClassificationEntry): number {
  return Number(left.operation > right.operation) - Number(left.operation < right.operation);
}

/**
 * The whole table: the CLI families, then the runtime-method families, each by family, then by
 * operation. Every operation appears once.
 */
export const CLASSIFICATION_TABLE: readonly ClassificationEntry[] = [
  ...CLASSIFICATION_FAMILIES,
  ...RPC_CLASSIFICATION_FAMILIES,
].flatMap((family) => [...family.rows].sort(compareOperations));
