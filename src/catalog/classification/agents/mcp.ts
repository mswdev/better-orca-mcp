import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  self,
} from "../../classification-row.js";

/** `mcp list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const MCP_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Classification of `orca mcp`, one row per command path and alias. */
export const MCP_ROWS: readonly ClassificationEntry[] = [
  self("cli:mcp connect", {
    reason: "Runs one of this machine's MCP servers over stdio.",
    source: "src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:17 (hidden)",
  }),
  self("cli:mcp env", {
    reason: "Prints a saved MCP server environment from this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:37 (hidden)",
  }),
  self("cli:mcp exec", {
    reason: "Starts one of this machine's command MCP servers.",
    source: "src/cli/dispatch/remote-selection-scope.ts:16; src/cli/specs/mcp.ts:27 (hidden)",
  }),
  entry("cli:mcp list", "read", {
    reason: "Lists the MCP servers configured on the selected host (mcpServers.list).",
    source: "src/cli/specs/mcp.ts:7; src/cli/mcp/mcp-list.ts",
    argumentRule: MCP_LIST_RULE,
  }),
  self("cli:mcp stdio-bridge", {
    reason: "Runs an arbitrary command on this machine as an MCP bridge.",
    source: "src/cli/index.ts:15",
  }),
];
