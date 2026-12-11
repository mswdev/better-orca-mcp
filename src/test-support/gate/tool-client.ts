/**
 * TEST SUPPORT ONLY: a real MCP client connected in memory, over the real stdio transport and
 * server assembly, to a server offering the tools given. Tool tests call tools exactly as a
 * client would, in either protocol era, with a fake gate and target registry behind them.
 */
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { type Logger, pino } from "pino";
import { type Env, loadEnv } from "../../config/env.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";
import type { PolicyGate } from "../../policy/gate.js";
import type { Tier, TransportMode } from "../../policy/tier.js";
import { buildServer, type ProtocolEra, type ServerCaller } from "../../server.js";
import type { ToolRegistration } from "../../tools/registry.js";
import { createServerEvents } from "../../transport/server-events.js";
import { startStdioTransport } from "../../transport/stdio.js";

/** What the server behind the client is built with. */
export interface ToolServerSetup {
  readonly tools: readonly ToolRegistration[];
  readonly gate: PolicyGate;
  readonly targets: TargetRegistry;
  /** The stdio client's tier; `full` by default. */
  readonly tier?: Tier;
  /** Configuration variables, as `loadEnv` reads them. */
  readonly variables?: Readonly<Record<string, string>>;
  /** The server's logger; silent by default. */
  readonly logger?: Logger;
  /** The protocol era of the client; `modern` by default. */
  readonly era?: ProtocolEra;
  /**
   * The transport mode the server's caller has; `stdio` by default. `http` keeps the in-memory
   * connection but gives the server a bearer caller over HTTP, as the HTTP transport would, so
   * the policy gate decides as it does for an HTTP client.
   */
  readonly mode?: TransportMode;
}

/** The caller as the transport made it, or as the HTTP transport would for a bearer client. */
function callerInMode(caller: ServerCaller, mode: TransportMode | undefined): ServerCaller {
  if (mode !== "http") {
    return caller;
  }
  return {
    ...caller,
    mode: "http",
    auth: { scheme: "bearer", clientId: "bearer", tier: caller.auth.tier },
  };
}

/** A connected client and how to close it. */
export interface ToolClient {
  readonly client: Client;
  readonly env: Env;
  close(): Promise<void>;
}

/** How each era's client is configured. */
const CLIENT_OPTIONS: Record<ProtocolEra, ClientOptions | undefined> = {
  modern: { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  legacy: undefined,
};

/**
 * Connects a real client to a server offering the tools given.
 *
 * @param setup - Tools, gate, targets, tier, configuration, logger and era.
 * @returns The client, the configuration the server used, and a close function.
 */
export async function connectToolClient(setup: ToolServerSetup): Promise<ToolClient> {
  const env = loadEnv({ variables: { ...setup.variables } });
  const logger = setup.logger ?? pino({ level: "silent" });
  const events = createServerEvents(logger);
  const dependencies = {
    env,
    logger,
    changes: events.publisher,
    gate: setup.gate,
    targets: setup.targets,
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const handle = startStdioTransport({
    serverTier: setup.tier ?? "full",
    createServer: (caller) =>
      buildServer(dependencies, callerInMode(caller, setup.mode), { tools: setup.tools }),
    bus: events.bus,
    logger,
    connection: serverSide,
  });
  const client = new Client(
    { name: "tool-test-client", version: "0.0.0" },
    CLIENT_OPTIONS[setup.era ?? "modern"],
  );
  await client.connect(clientSide);
  const close = async () => {
    await client.close();
    await handle.close();
  };
  return { client, env, close };
}

/** A tool result's error, parsed from its JSON text. */
export function errorOf(result: { content?: unknown; isError?: boolean }): Record<string, unknown> {
  const [block] = result.content as { type: string; text: string }[];
  return JSON.parse(block?.text ?? "{}").error;
}

/** A tool result as the client receives it. */
export interface ReceivedToolResult {
  readonly isError?: boolean;
  readonly structuredContent?: Record<string, unknown>;
  readonly content?: unknown;
}

/**
 * Connects, calls one tool once and disconnects.
 *
 * @param setup - The server behind the client.
 * @param name - The tool.
 * @param args - Its arguments.
 * @returns The result.
 */
export async function callToolOnce(
  setup: ToolServerSetup,
  name: string,
  args: Record<string, unknown>,
): Promise<ReceivedToolResult> {
  const connected = await connectToolClient(setup);
  try {
    return (await connected.client.callTool({ name, arguments: args })) as ReceivedToolResult;
  } finally {
    await connected.close();
  }
}
