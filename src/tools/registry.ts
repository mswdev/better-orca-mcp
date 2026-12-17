import type { McpServer } from "@modelcontextprotocol/server";
import type { ToolDependencies, ToolRegistration } from "./_shared/tool-context.js";
import { ORCA_AGENT_RESPOND_TOOL } from "./agent-messaging/orca-agent-respond.js";
import { ORCA_AGENT_SEND_TOOL } from "./agent-messaging/orca-agent-send.js";
import { ORCA_AGENT_WAIT_TOOL } from "./agent-messaging/orca-agent-wait.js";
import { ORCA_AGENT_LIST_TOOL } from "./agents/orca-agent-list.js";
import { ORCA_AGENT_READ_TOOL } from "./agents/orca-agent-read.js";
import { ORCA_FLEET_STATUS_TOOL } from "./agents/orca-fleet-status.js";
import { ORCA_DESCRIBE_TOOL } from "./catalog/orca-describe.js";
import { ORCA_RUN_READ_TOOL } from "./catalog/orca-run-read.js";
import { ORCA_RUN_WRITE_TOOL } from "./catalog/orca-run-write.js";
import { ORCA_SEARCH_TOOL } from "./catalog/orca-search.js";
import { ORCA_RUN_PAGE_TOOL } from "./catalog/run-page/orca-run-page.js";
import { ORCA_EVENTS_SINCE_TOOL } from "./events/orca-events-since.js";
import { ORCA_EXECUTE_TOOL } from "./execute/orca-execute.js";
import { ORCA_SESSION_SEARCH_TOOL } from "./sessions/orca-session-search.js";
import { ORCA_TARGETS_TOOL } from "./targets/orca-targets.js";
import { ORCA_WORK_START_TOOL } from "./work-start/orca-work-start.js";
import { ORCA_WORKTREE_LIST_TOOL } from "./worktrees/orca-worktree-list.js";

export type { ToolDependencies, ToolRegistration } from "./_shared/tool-context.js";

/**
 * Every tool, in registration order. This file is the one place that gathers the tools from
 * their feature directories. The tool list is the same for every caller of one server
 * process: MCP `2026-07-28` forbids `tools/list` from varying per connection.
 */
export const TOOL_REGISTRATIONS: readonly ToolRegistration[] = [
  ORCA_TARGETS_TOOL,
  ORCA_WORKTREE_LIST_TOOL,
  ORCA_FLEET_STATUS_TOOL,
  ORCA_AGENT_LIST_TOOL,
  ORCA_AGENT_READ_TOOL,
  ORCA_EVENTS_SINCE_TOOL,
  ORCA_SESSION_SEARCH_TOOL,
  ORCA_AGENT_SEND_TOOL,
  ORCA_AGENT_WAIT_TOOL,
  ORCA_AGENT_RESPOND_TOOL,
  ORCA_WORK_START_TOOL,
  ORCA_SEARCH_TOOL,
  ORCA_DESCRIBE_TOOL,
  ORCA_RUN_READ_TOOL,
  ORCA_RUN_WRITE_TOOL,
  ORCA_RUN_PAGE_TOOL,
  ORCA_EXECUTE_TOOL,
];

/**
 * Registers tools on a server.
 *
 * @param server - The server instance being built.
 * @param dependencies - What the tools need.
 * @param registrations - The tools to register; {@link TOOL_REGISTRATIONS} outside tests.
 */
export function registerTools(
  server: McpServer,
  dependencies: ToolDependencies,
  registrations: readonly ToolRegistration[] = TOOL_REGISTRATIONS,
): void {
  for (const register of registrations) {
    register(server, dependencies);
  }
}
