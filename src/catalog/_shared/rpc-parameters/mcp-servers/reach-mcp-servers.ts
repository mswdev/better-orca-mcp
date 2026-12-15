import {
  callerReach,
  pathReach,
  type RpcParameterReach,
  selectorReach,
  valueReach,
} from "../reach-row.js";

/** Where Orca declares a server's config, shared with the bots' own tools. */
const SERVER_CONFIG = "src/shared/bot-tools.ts:100";
/** Where Orca resolves what `mcpServers.connect` returns from the caller's claims. */
const CONNECTION = "src/main/mcp-servers/mcp-server-connection.ts";

const CONFIG_ROWS: readonly RpcParameterReach[] = ["mcpServers.add", "mcpServers.update"].flatMap(
  (method) => [
    valueReach(method, "config.args", {
      kind: "command",
      detail: "the arguments of the command agents on the host start as an MCP server",
      source: SERVER_CONFIG,
    }),
    valueReach(method, "config.command", {
      kind: "command",
      detail: "a program agents on the host start as an MCP server",
      source: SERVER_CONFIG,
    }),
    valueReach(method, "config.env", {
      kind: "secret",
      detail:
        "environment values for the server's command; they can carry keys, and Orca stores them as credentials",
      source: SERVER_CONFIG,
    }),
    valueReach(method, "config.headers", {
      kind: "secret",
      detail:
        "headers sent to the server's address; they can carry keys, and Orca stores them as credentials",
      source: SERVER_CONFIG,
    }),
    selectorReach(method, "config.url", {
      selector: "third-party",
      detail:
        "the address of an MCP server agents on the host call; the caller chooses the endpoint",
      source: SERVER_CONFIG,
    }),
  ],
);

const CONNECT_ROWS: readonly RpcParameterReach[] = [
  callerReach("mcpServers.connect", "callerSessionId", {
    detail:
      "names the session the call comes from; a bot's chat picks that bot and its workspace, a look-around session gets nothing, and Orca takes the claim from any caller on the host",
    source: `${CONNECTION}:63`,
  }),
  callerReach("mcpServers.connect", "workspaceId", {
    detail:
      "names the workspace the calling agent runs in; it picks the workspace whose servers are on, or the bot whose home it is, and Orca takes the claim from any caller on the host",
    source: `${CONNECTION}:82,97`,
  }),
  valueReach("mcpServers.connect", "botToken", {
    kind: "secret",
    callerOnly: true,
    detail: "a bot run's tool token; it picks that bot, and an ended token is refused",
    source: `${CONNECTION}:71`,
  }),
  pathReach("mcpServers.connect", "cwd", {
    access: "read",
    scope: "host",
    detail:
      "the calling agent's folder on the host, whose own MCP files Orca reads for server names it leaves to them",
    source: `${CONNECTION}:134`,
  }),
];

/** What the parameters of the runtime's MCP server list methods reach, by kind of row. */
export const RPC_MCP_SERVER_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...CONFIG_ROWS,
  ...CONNECT_ROWS,
  valueReach("mcpServers.add", "source", {
    kind: "command",
    detail:
      "pasted MCP config text; each server it names can be a command agents on the host start",
    source: "src/shared/rpc-contract/mcp-servers-params.ts:23",
  }),
];
