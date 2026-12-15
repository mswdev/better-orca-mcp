/**
 * What the parameters of the classified runtime methods reach: the selectors that choose a record,
 * another machine or a third-party service; the paths the runtime opens, lists, writes or runs a
 * process in, with how it limits them; the secrets it checks, stores or hands on; the commands it
 * runs; the parameters that say who the caller is; and the switches that raise a method's class.
 *
 * Found by tracing each classified method's handler at the pinned commit (`orca-pin.json`) for every
 * parameter whose name looks like a selector, a path, a secret or a command, and by reviewing every
 * boolean and enum parameter of the methods classed `read`. Parameters with those names that reach
 * nothing are listed, with why, in `parameter-reach.test.ts`, which fails while a classified
 * method's parameter is neither here nor there. Completeness is relative to those name patterns.
 *
 * Every row's `source` is relative to the Orca repository.
 *
 * This file is the composition root of the reach table: a family whose rows no longer fit beside
 * it lives in a child directory (`accounts/`, `artifacts/`, `automations/`, `bots/`, `clipboard/`,
 * `connectors/`, `desktop-browser-bridge/`, `host-capabilities/`, `layout/`, `link-preview/`, `managed-servers/`,
 * `markdown-tabs/`, `mcp-servers/`, `mobile/`, `notifications/`, `orca-account/`, `orcad/`, `paired-server-asks/`, `pairing/`, `plugins/`,
 * `skills/`, `ui/`, `workspace-ports/`), and this is the one file here that imports from those
 * children. A family file never imports another family's, and nothing else imports a family file;
 * `classification-structure.test.ts` pins both, as it does for `classification-table.ts`.
 */

import { RPC_ACCOUNT_PARAMETER_REACH } from "./accounts/reach-accounts.js";
import { RPC_ARTIFACT_PARAMETER_REACH } from "./artifacts/reach-artifacts.js";
import { RPC_AUTOMATION_PARAMETER_REACH } from "./automations/reach-automations.js";
import { RPC_BOT_PARAMETER_REACH } from "./bots/reach-bots.js";
import { RPC_CLIPBOARD_PARAMETER_REACH } from "./clipboard/reach-clipboard.js";
import { RPC_CONNECTOR_PARAMETER_REACH } from "./connectors/reach-connectors.js";
import { RPC_DESKTOP_BROWSER_BRIDGE_PARAMETER_REACH } from "./desktop-browser-bridge/reach-desktop-browser-bridge.js";
import { RPC_HOST_CAPABILITY_PARAMETER_REACH } from "./host-capabilities/reach-host-capabilities.js";
import { RPC_LAYOUT_PARAMETER_REACH } from "./layout/reach-layout.js";
import { RPC_LINK_PREVIEW_PARAMETER_REACH } from "./link-preview/reach-link-preview.js";
import { RPC_MANAGED_SERVER_PARAMETER_REACH } from "./managed-servers/reach-managed-servers.js";
import { RPC_MARKDOWN_TAB_PARAMETER_REACH } from "./markdown-tabs/reach-markdown-tabs.js";
import { RPC_MCP_SERVER_PARAMETER_REACH } from "./mcp-servers/reach-mcp-servers.js";
import { RPC_MOBILE_PARAMETER_REACH } from "./mobile/reach-mobile.js";
import { RPC_NOTIFICATION_PARAMETER_REACH } from "./notifications/reach-notifications.js";
import { RPC_ORCA_ACCOUNT_PARAMETER_REACH } from "./orca-account/reach-orca-account.js";
import { RPC_ORCAD_PARAMETER_REACH } from "./orcad/reach-orcad.js";
import { RPC_PAIRED_SERVER_ASK_PARAMETER_REACH } from "./paired-server-asks/reach-paired-server-asks.js";
import { RPC_PAIRING_PARAMETER_REACH } from "./pairing/reach-pairing.js";
import { RPC_PLUGIN_PARAMETER_REACH } from "./plugins/reach-plugins.js";
import { RPC_AGENT_PARAMETER_REACH } from "./reach-agents.js";
import { RPC_BROWSER_PARAMETER_REACH } from "./reach-browser.js";
import { RPC_CALLER_PARAMETER_REACH } from "./reach-callers.js";
import { RPC_FILE_PARAMETER_REACH } from "./reach-files.js";
import { RPC_HOST_PARAMETER_REACH } from "./reach-host.js";
import { RPC_INTEGRATION_PARAMETER_REACH } from "./reach-integrations.js";
import type { ReachNote, RpcParameterReach } from "./reach-row.js";
import { RPC_GIT_PARAMETER_REACH } from "./reach-source-control.js";
import { RPC_WORKSPACE_PARAMETER_REACH } from "./reach-workspaces.js";
import { RPC_SKILL_PARAMETER_REACH } from "./skills/reach-skills.js";
import { RPC_UI_PARAMETER_REACH } from "./ui/reach-ui.js";
import { RPC_WORKSPACE_PORT_PARAMETER_REACH } from "./workspace-ports/reach-workspace-ports.js";

/**
 * Selectors so common they are recorded once by name: each picks one of the runtime's own records,
 * on every method that takes it.
 */
export const COMMON_SELECTORS: Readonly<Record<string, ReachNote>> = {
  worktree: {
    detail:
      "picks a worktree, folder workspace or floating workspace the runtime records; `path:` matches only a recorded path",
    source: "src/main/runtime/workspaces/workspace-selectors.ts:146",
  },
  repo: {
    detail: "picks a repository the runtime records; `path:` matches only a recorded path",
    source: "src/main/runtime/workspaces/workspace-selectors.ts:254",
  },
  siteId: {
    detail: "picks a saved Jira site; it never names an endpoint",
    source: "src/main/jira/client.ts:46",
  },
};

/** Every row, by method, then by parameter. */
export const RPC_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...RPC_AGENT_PARAMETER_REACH,
  ...RPC_FILE_PARAMETER_REACH,
  ...RPC_GIT_PARAMETER_REACH,
  ...RPC_HOST_PARAMETER_REACH,
  ...RPC_INTEGRATION_PARAMETER_REACH,
  ...RPC_BROWSER_PARAMETER_REACH,
  ...RPC_BOT_PARAMETER_REACH,
  ...RPC_ACCOUNT_PARAMETER_REACH,
  ...RPC_ARTIFACT_PARAMETER_REACH,
  ...RPC_PAIRED_SERVER_ASK_PARAMETER_REACH,
  ...RPC_PLUGIN_PARAMETER_REACH,
  ...RPC_MCP_SERVER_PARAMETER_REACH,
  ...RPC_LAYOUT_PARAMETER_REACH,
  ...RPC_LINK_PREVIEW_PARAMETER_REACH,
  ...RPC_MANAGED_SERVER_PARAMETER_REACH,
  ...RPC_MARKDOWN_TAB_PARAMETER_REACH,
  ...RPC_SKILL_PARAMETER_REACH,
  ...RPC_AUTOMATION_PARAMETER_REACH,
  ...RPC_PAIRING_PARAMETER_REACH,
  ...RPC_UI_PARAMETER_REACH,
  ...RPC_ORCA_ACCOUNT_PARAMETER_REACH,
  ...RPC_ORCAD_PARAMETER_REACH,
  ...RPC_MOBILE_PARAMETER_REACH,
  ...RPC_NOTIFICATION_PARAMETER_REACH,
  ...RPC_DESKTOP_BROWSER_BRIDGE_PARAMETER_REACH,
  ...RPC_HOST_CAPABILITY_PARAMETER_REACH,
  ...RPC_CLIPBOARD_PARAMETER_REACH,
  ...RPC_CONNECTOR_PARAMETER_REACH,
  ...RPC_CALLER_PARAMETER_REACH,
  ...RPC_WORKSPACE_PARAMETER_REACH,
  ...RPC_WORKSPACE_PORT_PARAMETER_REACH,
].sort(compareReach);

/**
 * Orders rows by method, then by parameter.
 *
 * @param left - One row.
 * @param right - Another row.
 * @returns A negative number, zero or a positive number, as `Array.prototype.sort` expects.
 */
function compareReach(left: RpcParameterReach, right: RpcParameterReach): number {
  return (
    left.method.localeCompare(right.method, "en") ||
    left.parameter.localeCompare(right.parameter, "en")
  );
}

/**
 * The rows of one runtime method.
 *
 * @param method - A runtime method name, such as `git.diff`.
 * @returns Its rows, possibly none.
 */
export function findParameterReach(method: string): readonly RpcParameterReach[] {
  return RPC_PARAMETER_REACH.filter((row) => row.method === method);
}

/**
 * The paths of one method's parameters that name the caller: its `caller` rows, and the secrets
 * marked `callerOnly`. This server refuses every one from a client, at the gate and again in the
 * native backend.
 *
 * @param method - A runtime method name.
 * @returns The paths, possibly none.
 */
export function findCallerParameterPaths(method: string): string[] {
  return findParameterReach(method)
    .filter((row) => row.kind === "caller" || row.callerOnly === true)
    .map((row) => row.parameter);
}
