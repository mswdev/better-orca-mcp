import type { McpServer } from "@modelcontextprotocol/server";
import type { ToolDependencies, ToolRegistration } from "./_shared/tool-context.js";
import { ORCA_TARGETS_TOOL } from "./targets/orca-targets.js";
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
