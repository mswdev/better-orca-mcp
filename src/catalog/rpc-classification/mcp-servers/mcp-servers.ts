import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Why a server change that answers the saved server is `admin`, by this file's rule. */
const ANSWERS_SAVED_SERVER =
  "Its answer is the saved server with its address or full command line unmasked, which can carry a key.";
/** Why a sign-in cancel stays below `admin`, though its answer can be the waiting view. */
const CANCEL_ANSWER =
  "Its answer can still be the waiting view with the sign-in's authorization address, but this call ends that sign-in, so the address no longer completes one.";
/** Where a server's answer gets its saved address or command line. */
const SERVER_DETAIL =
  "src/main/mcp-servers/mcp-host-list.ts:45-56; src/shared/bot-tools.ts:214-215";

/** Classification of the host's MCP server list (`mcpServers`). Every method needs only Orca's `workspace` permission. Anything that returns a server's saved address or command is `admin`, because an address or argument can carry a key. */
export const RPC_MCP_SERVER_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:mcpServers.add", "exec", {
    reason:
      "Adds MCP servers to the host's list, from a config or pasted text: a command that agents on the host start, or an address they call.",
    source: rpcSource("mcp-servers.ts:115"),
  }),
  entry("rpc:mcpServers.agentFiles.allow", "admin", {
    reason:
      "Gives or withdraws the user's consent for Orca to write its servers into Grok's, Cursor's or Droid's own MCP file, so those agents start them too.",
    source: rpcSource("mcp-servers.ts:285", "src/main/mcp-servers/mcp-host-list.ts:172"),
  }),
  entry("rpc:mcpServers.cancelProblems", "write", {
    reason:
      "Cancels the caller's own health check; its command and servers close once no other client waits on it.",
    source: rpcSource("mcp-servers.ts:215"),
  }),
  entry("rpc:mcpServers.connect", "admin", {
    reason:
      "Returns how an agent on this host reaches one server: its command, arguments and saved environment values, or a relay address with a bearer token. Refused from a paired device. `callerSessionId` and `workspaceId` can name any bot's session or home workspace, which picks the bot and its workspace.",
    source: rpcSource(
      "mcp-servers.ts:298",
      "src/main/mcp-servers/mcp-server-connection.ts:55-95,161-175",
    ),
  }),
  entry("rpc:mcpServers.copy", "admin", {
    reason: `Copies a server the user already configured in an agent's own MCP file into the host's list; the caller picks it by key and cannot change its command. ${ANSWERS_SAVED_SERVER}`,
    source: rpcSource(
      "mcp-servers.ts:278",
      "src/main/mcp-servers/agent-configs/agent-mcp-import.ts:220",
      "src/main/runtime/rpc/methods/mcp-servers-import.ts:105-136",
      SERVER_DETAIL,
    ),
  }),
  entry("rpc:mcpServers.details", "admin", {
    reason:
      "Returns one server's saved address or command and arguments unmasked (header and env values masked); an address or argument can carry a key.",
    source: rpcSource("mcp-servers.ts:139", "src/main/mcp-servers/mcp-host-list.ts:345"),
  }),
  entry("rpc:mcpServers.discover", "admin", {
    reason:
      "Lists the servers in the host agents' own MCP files, each with its address or full command line unmasked; an address or argument can carry a key.",
    source: rpcSource(
      "mcp-servers.ts:262",
      "src/main/mcp-servers/agent-configs/agent-mcp-import.ts:144,192",
    ),
  }),
  entry("rpc:mcpServers.list", "admin", {
    reason:
      "Lists the host's MCP servers; each server's detail is its saved address or full command line, unmasked, and an address or argument can carry a key.",
    source: rpcSource("mcp-servers.ts:104", "src/main/mcp-servers/mcp-host-list.ts:46-57,156"),
  }),
  entry("rpc:mcpServers.move", "admin", {
    reason: `Moves a server the user already configured in an agent's own MCP file into the host's list and removes it from the agent files; the caller picks it by key. ${ANSWERS_SAVED_SERVER}`,
    source: rpcSource(
      "mcp-servers.ts:271",
      "src/main/mcp-servers/agent-configs/agent-mcp-import.ts:246-272",
      "src/main/runtime/rpc/methods/mcp-servers-import.ts:105-136",
      SERVER_DETAIL,
    ),
  }),
  entry("rpc:mcpServers.previewPaste", "read", {
    reason:
      "Shows the servers a pasted config names, under the names an add would keep; it saves nothing and starts nothing.",
    source: rpcSource("mcp-servers-paste.ts:12"),
  }),
  entry("rpc:mcpServers.problems", "exec", {
    reason:
      "Health-checks the host's servers through an agent's CLI, which starts each stdio server's command; the remote scope checks only address servers. A problem's detail is the CLI's or the server's own output text, to which Orca adds no saved address, so the answer stays below `admin`.",
    source: rpcSource("mcp-servers.ts:175"),
  }),
  entry("rpc:mcpServers.remove", "destructive", {
    reason:
      "Removes a server from the host's list and deletes its saved header values and sign-in from the credential store.",
    source: rpcSource("mcp-servers.ts:161", "src/main/bots/bot-tools-file.ts:114"),
  }),
  entry("rpc:mcpServers.sessions.restart", "admin", {
    reason:
      "Restarts the host's idle agent terminals that run on an older server list, resuming each conversation in place; busy terminals are never restarted.",
    source: rpcSource(
      "mcp-servers.ts:320",
      "src/main/runtime/session-lifecycle/projection/mcp-stale-terminal-restart.ts:65",
    ),
  }),
  entry("rpc:mcpServers.sessions.stale", "read", {
    reason: "Counts the host's agent terminals still running on an older server list.",
    source: rpcSource("mcp-servers.ts:312"),
  }),
  entry("rpc:mcpServers.setAgentEnabled", "admin", {
    reason: `Turns one server on or off for one agent. ${ANSWERS_SAVED_SERVER}`,
    source: rpcSource("mcp-servers.ts:91,225-235", SERVER_DETAIL),
  }),
  entry("rpc:mcpServers.setSharedProcess", "admin", {
    reason: `Sets whether Orca runs a command server once for every agent instead of once per agent. ${ANSWERS_SAVED_SERVER}`,
    source: rpcSource("mcp-servers.ts:91,251-258", SERVER_DETAIL),
  }),
  entry("rpc:mcpServers.setWorkspaces", "admin", {
    reason: `Sets the workspaces where one server is on. ${ANSWERS_SAVED_SERVER}`,
    source: rpcSource("mcp-servers.ts:91,237-250", SERVER_DETAIL),
  }),
  entry("rpc:mcpServers.signIn.cancel", "write", {
    reason: `Cancels a sign-in the caller started. ${CANCEL_ANSWER}`,
    source: rpcSource("mcp-servers-sign-in.ts:96"),
  }),
  entry("rpc:mcpServers.signIn.finish", "admin", {
    reason:
      "Finishes a server sign-in with the returned query, which carries the authorization code.",
    source: rpcSource("mcp-servers-sign-in.ts:85"),
  }),
  entry("rpc:mcpServers.signIn.start", "admin", {
    reason:
      "Starts an OAuth sign-in to one server for the calling client; refused from a client that cannot sign in on this host.",
    source: rpcSource("mcp-servers-sign-in.ts:37"),
  }),
  entry("rpc:mcpServers.signIn.wait", "admin", {
    reason:
      "Waits for a server sign-in and answers its authorization address while it waits; whoever opens that address can finish the sign-in with an account of their own. Every client of this server is the same caller to Orca, so a sign-in keyed to the caller does not keep it from a client that did not start it.",
    source: rpcSource("mcp-servers-sign-in.ts:70", "src/shared/bot-tool-sign-in.ts:57-72"),
  }),
  entry("rpc:mcpServers.signOut", "destructive", {
    reason: "Signs a server out and deletes its stored sign-in, which only a person can redo.",
    source: rpcSource(
      "mcp-servers-sign-in.ts:61",
      "src/main/mcp-servers/mcp-host-list-sign-in.ts:54",
    ),
  }),
  entry("rpc:mcpServers.update", "destructive", {
    reason:
      "Changes a server's command, address or saved values; a new address drops its stored sign-in, which only a person can redo, and new header or environment values replace the saved ones.",
    source: rpcSource("mcp-servers.ts:145", "src/main/mcp-servers/mcp-host-list.ts:187"),
  }),
];
